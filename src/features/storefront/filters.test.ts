import { describe, expect, it } from 'vitest';
import {
  EFFECTIVE_PRICE_SQL,
  EMPTY_FILTER_CLAUSE,
  IN_STOCK_SQL,
  MAX_CATEGORY_FILTERS,
  MAX_PRICE_MAJOR,
  NO_FILTERS,
  buildFiltersModel,
  hasStorefrontFilters,
  listHref,
  parseStorefrontFilters,
  priceChipLabel,
  storefrontFilterClause,
  type StorefrontFilters,
} from './filters';

const parse = (qs: string, allowCategories = true, currency = 'usd') =>
  parseStorefrontFilters(new URLSearchParams(qs), { allowCategories, currency });

describe('parseStorefrontFilters', () => {
  it('reads min, max, stock and repeated cat', () => {
    expect(parse('min=10&max=50&stock=in&cat=apparel&cat=home-goods')).toEqual({
      min: 10,
      max: 50,
      inStock: true,
      categories: ['apparel', 'home-goods'],
    });
  });

  it('ignores anything outside the whitelist', () => {
    expect(parse('sort=price&page=3&foo=bar')).toEqual(NO_FILTERS);
    expect(hasStorefrontFilters(parse('sort=price&page=3'))).toBe(false);
  });

  it('accepts non-negative amounts within the currency decimals', () => {
    for (const bad of ['', 'abc', '-3', '-0.5', '1e3', '12345678', ' ', '0x10', '1,000', '1.234', '.5', '5.', 'NaN', 'Infinity'])
      expect(parse(`max=${encodeURIComponent(bad)}`).max).toBeNull();
    expect(parse('max=9.99').max).toBe(9.99);
    expect(parse('max=10.5').max).toBe(10.5);
    expect(parse('max=0').max).toBe(0);
    expect(parse('min=0.01').min).toBe(0.01);
    expect(parse(`max=${MAX_PRICE_MAJOR}`).max).toBe(MAX_PRICE_MAJOR);
    expect(parse(`max=${MAX_PRICE_MAJOR + 1}`).max).toBeNull();
  });

  it('respects zero- and three-decimal currencies', () => {
    expect(parse('max=9.99', true, 'jpy').max).toBeNull();
    expect(parse('max=999', true, 'jpy').max).toBe(999);
    expect(parse('max=9.999', true, 'bhd').max).toBe(9.999);
    expect(parse('max=9.9999', true, 'bhd').max).toBeNull();
  });

  it('treats min=0 as no filter: no chip, no noindex', () => {
    for (const z of ['0', '0.00', '000']) {
      const f = parse(`min=${z}`);
      expect(f.min).toBeNull();
      expect(hasStorefrontFilters(f)).toBe(false);
    }
    expect(parse('min=0&max=20')).toMatchObject({ min: null, max: 20 });
  });

  it('swaps an inverted range instead of matching nothing', () => {
    expect(parse('min=50&max=10')).toMatchObject({ min: 10, max: 50 });
  });

  it('stock only means "in"', () => {
    expect(parse('stock=in').inStock).toBe(true);
    expect(parse('stock=out').inStock).toBe(false);
    expect(parse('stock=1').inStock).toBe(false);
  });

  it('keeps only well-formed, unique, bounded category slugs', () => {
    expect(parse('cat=Apparel&cat=apparel').categories).toEqual(['apparel']);
    expect(parse("cat=a'b&cat=a%20b&cat=&cat=--&cat=ok-slug").categories).toEqual(['ok-slug']);
    expect(parse(`cat=${'a'.repeat(81)}`).categories).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => `cat=c${i}`).join('&');
    expect(parse(many).categories).toHaveLength(MAX_CATEGORY_FILTERS);
  });

  it('ignores cat where categories are not offered (category pages)', () => {
    expect(parse('cat=apparel&min=5', false)).toEqual({
      min: 5,
      max: null,
      inStock: false,
      categories: [],
    });
  });
});

describe('storefrontFilterClause', () => {
  it('is empty without filters', () => {
    expect(storefrontFilterClause(NO_FILTERS, 'usd')).toBe(EMPTY_FILTER_CLAUSE);
  });

  it('binds every value and never interpolates one', () => {
    const hostile: StorefrontFilters = {
      min: 1,
      max: 2,
      inStock: true,
      categories: ["x'); DROP TABLE products;--"],
    };
    const { sql, params } = storefrontFilterClause(hostile, 'usd');
    expect(sql).not.toContain('DROP');
    expect(sql).not.toContain("x'");
    expect(params).toContain("x'); DROP TABLE products;--");
    // one placeholder per bound value
    expect(sql.match(/\?/g)).toHaveLength(params.length);
  });

  it('starts with AND so it appends to WHERE p.active = 1', () => {
    const { sql } = storefrontFilterClause({ ...NO_FILTERS, inStock: true }, 'usd');
    expect(sql.startsWith(' AND ')).toBe(true);
    expect(sql).toBe(` AND ${IN_STOCK_SQL}`);
    expect(sql).toContain('product_variants');
  });

  it('converts major units with the currency scale', () => {
    const f = { ...NO_FILTERS, min: 10, max: 50 };
    expect(storefrontFilterClause(f, 'usd').params).toEqual([1000, 5000]);
    expect(storefrontFilterClause(f, 'jpy').params).toEqual([10, 50]);
    expect(storefrontFilterClause(f, 'bhd').params).toEqual([10_000, 50_000]);
  });

  it('converts decimal bounds to minor units without float drift', () => {
    const f = { ...NO_FILTERS, min: 0.1, max: 9.99 };
    expect(storefrontFilterClause(f, 'usd').params).toEqual([10, 999]);
    expect(storefrontFilterClause({ ...NO_FILTERS, max: 1.005 }, 'bhd').params).toEqual([1005]);
  });

  it('compares the effective (variant-aware) price', () => {
    const { sql } = storefrontFilterClause({ ...NO_FILTERS, min: 5 }, 'usd');
    expect(sql).toBe(` AND ${EFFECTIVE_PRICE_SQL} >= ?`);
    expect(sql).toContain('MIN(v.price_cents)');
    expect(sql).toContain('COALESCE');
  });

  it('builds one placeholder per category, descendants included', () => {
    const { sql, params } = storefrontFilterClause(
      { ...NO_FILTERS, categories: ['a', 'b', 'c'] },
      'usd',
    );
    expect(sql).toContain('slug IN (?,?,?)');
    expect(sql).toContain('WITH RECURSIVE sub');
    expect(params).toEqual(['a', 'b', 'c']);
  });

  it('orders bound values exactly as the placeholders appear', () => {
    const { sql, params } = storefrontFilterClause(
      { min: 1, max: 2, inStock: true, categories: ['x'] },
      'usd',
    );
    const order = [...sql.matchAll(/>= \?|<= \?|slug IN \(\?\)/g)].map((m) => m[0]);
    expect(order).toEqual(['>= ?', '<= ?', 'slug IN (?)']);
    expect(params).toEqual([100, 200, 'x']);
  });
});

describe('listHref', () => {
  it('equals the old sort/page URLs when no filter is active', () => {
    expect(listHref('/products', {})).toBe('/products');
    expect(listHref('/products', { sort: 'price', dir: 'asc' })).toBe('/products?sort=price&dir=asc');
    expect(listHref('/products', { sort: 'price', page: 3 })).toBe('/products?sort=price&page=3');
    expect(listHref('/products', { page: 1 })).toBe('/products');
  });

  it('carries filters in a fixed order so equivalent states share one URL', () => {
    const f: StorefrontFilters = { min: 5, max: 20, inStock: true, categories: ['b', 'a'] };
    expect(listHref('/products', { sort: 'name', dir: 'asc', page: 2 }, f)).toBe(
      '/products?sort=name&dir=asc&cat=b&cat=a&min=5&max=20&stock=in&page=2',
    );
  });

  it('preserves a zero upper bound and decimal bounds', () => {
    expect(listHref('/c', {}, { ...NO_FILTERS, max: 0 })).toBe('/c?max=0');
    expect(listHref('/c', {}, { ...NO_FILTERS, max: 9.99 })).toBe('/c?max=9.99');
  });
});

describe('buildFiltersModel', () => {
  const options = [
    { slug: 'apparel', name: 'Apparel', depth: 0 },
    { slug: 'tees', name: 'Tees', depth: 1 },
  ];
  const model = (filters: StorefrontFilters, over = {}) =>
    buildFiltersModel({
      base: '/products',
      sort: 'newest',
      dir: 'desc',
      filters,
      currency: 'usd',
      resultCount: 7,
      categoryOptions: options,
      ...over,
    });

  it('is inactive with no chips and no clear link', () => {
    const m = model(NO_FILTERS);
    expect(m.active).toBe(false);
    expect(m.chips).toEqual([]);
    expect(m.clearHref).toBeNull();
    expect(m.resultCount).toBe(7);
  });

  it('builds one chip per condition, each removing only itself', () => {
    const m = model({ min: 10, max: 50, inStock: true, categories: ['apparel', 'tees'] });
    expect(m.chips.map((c) => c.key)).toEqual(['cat:apparel', 'cat:tees', 'price', 'stock']);
    const byKey = Object.fromEntries(m.chips.map((c) => [c.key, c]));
    expect(byKey['cat:apparel']!.removeHref).toBe('/products?cat=tees&min=10&max=50&stock=in');
    expect(byKey['price']!.removeHref).toBe('/products?cat=apparel&cat=tees&stock=in');
    expect(byKey['stock']!.removeHref).toBe('/products?cat=apparel&cat=tees&min=10&max=50');
    expect(byKey['cat:apparel']!.label).toBe('Apparel');
    expect(byKey['price']!.label).toBe('$10.00 – $50.00');
  });

  it('removing the last condition returns the bare list; sort is kept', () => {
    const m = model({ ...NO_FILTERS, inStock: true }, { sort: 'price', dir: 'asc' });
    expect(m.chips[0]!.removeHref).toBe('/products?sort=price&dir=asc');
    expect(m.clearHref).toBe('/products?sort=price&dir=asc');
    expect(model({ ...NO_FILTERS, inStock: true }).clearHref).toBe('/products');
  });

  it('labels chips for assistive tech in the page language', () => {
    expect(model({ ...NO_FILTERS, inStock: true }).chips[0]!.ariaLabel).toBe(
      'Remove filter: In stock',
    );
    const zh = model({ ...NO_FILTERS, categories: ['apparel'] }, { locale: 'zh' });
    expect(zh.chips[0]!.ariaLabel).toBe('移除 筛选：Apparel');
  });

  it('marks checked categories and exposes current price and stock', () => {
    const m = model({ min: 3, max: null, inStock: true, categories: ['tees'] });
    expect(m.categories).toEqual([
      { value: 'apparel', label: 'Apparel', checked: false, depth: 0 },
      { value: 'tees', label: 'Tees', checked: true, depth: 1 },
    ]);
    expect(m.price).toEqual({ min: '3', max: '', currency: 'USD' });
    expect(m.inStock).toBe(true);
  });

  it('offers no category list where none is given (category pages)', () => {
    expect(model(NO_FILTERS, { categoryOptions: undefined }).categories).toEqual([]);
  });

  it('carries non-default sort through the GET form as hidden fields', () => {
    expect(model(NO_FILTERS).hidden).toEqual([]);
    expect(model(NO_FILTERS, { sort: 'price', dir: 'asc' }).hidden).toEqual([
      { name: 'sort', value: 'price' },
      { name: 'dir', value: 'asc' },
    ]);
  });

  it('falls back to the slug for a category that no longer exists', () => {
    expect(model({ ...NO_FILTERS, categories: ['gone'] }).chips[0]!.label).toBe('gone');
  });
});

describe('priceChipLabel', () => {
  it('reads as a range, a floor, or a ceiling', () => {
    expect(priceChipLabel({ min: 5, max: 9 }, 'usd', 'en')).toBe('$5.00 – $9.00');
    expect(priceChipLabel({ min: 5, max: null }, 'usd', 'en')).toBe('From $5.00');
    expect(priceChipLabel({ min: null, max: 9 }, 'usd', 'en')).toBe('Up to $9.00');
    expect(priceChipLabel({ min: 5, max: null }, 'usd', 'zh')).toBe('$5.00 起');
  });
});
