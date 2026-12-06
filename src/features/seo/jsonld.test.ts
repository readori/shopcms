import { describe, it, expect } from 'vitest';
import {
  buildBreadcrumbList,
  buildItemList,
  buildOrganizationJsonLd,
  buildProductJsonLd,
  offerPricesCents,
  buildWebSiteJsonLd,
  serializeJsonLd,
  type ProductJsonLdInput,
} from './jsonld';

const origin = 'https://shop.example';
const base: ProductJsonLdInput = {
  locale: 'en',
  origin,
  storeName: 'QIWU',
  path: '/products/tee',
  name: 'Tee',
  description: 'A tee.',
  sku: 'prod_abc',
  images: [`${origin}/images/a.png`, `${origin}/images/b.png`],
  currency: 'usd',
  priceCents: 2400,
  variantPricesCents: [],
  inStock: true,
};

describe('buildProductJsonLd', () => {
  it('emits a simple Offer with the real price', () => {
    const ld = buildProductJsonLd(base) as any;
    expect(ld['@type']).toBe('Product');
    expect(ld.inLanguage).toBe('en');
    expect(ld.url).toBe('https://shop.example/products/tee');
    expect(ld.brand).toEqual({ '@type': 'Brand', name: 'QIWU' });
    expect(ld.sku).toBe('prod_abc');
    expect(ld.image).toHaveLength(2);
    expect(ld.offers).toEqual({
      '@type': 'Offer',
      price: '24.00',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      url: 'https://shop.example/products/tee',
    });
  });

  it('localizes language and url for zh', () => {
    const ld = buildProductJsonLd({ ...base, locale: 'zh' }) as any;
    expect(ld.inLanguage).toBe('zh-Hans');
    expect(ld.url).toBe('https://shop.example/zh/products/tee');
    expect(ld.offers.url).toBe('https://shop.example/zh/products/tee');
  });

  it('uses AggregateOffer when there are variants', () => {
    const ld = buildProductJsonLd({ ...base, variantPricesCents: [2400, 3000, 2800], inStock: false }) as any;
    expect(ld.offers).toMatchObject({
      '@type': 'AggregateOffer',
      lowPrice: '24.00',
      highPrice: '30.00',
      offerCount: 3,
      priceCurrency: 'USD',
      availability: 'https://schema.org/OutOfStock',
    });
    expect(ld.offers.price).toBeUndefined();
  });

  it('respects zero-decimal currencies', () => {
    const ld = buildProductJsonLd({ ...base, currency: 'JPY', priceCents: 1500 }) as any;
    expect(ld.offers.price).toBe('1500');
  });

  it('omits rating and reviews when absent or count < 1', () => {
    for (const rating of [undefined, { value: 5, count: 0 }, { value: 5, count: 0, reviews: [{ author: 'A', rating: 5, date: '2026-01-01', body: 'x' }] }]) {
      const ld = buildProductJsonLd({ ...base, rating }) as any;
      expect(ld.aggregateRating).toBeUndefined();
      expect(ld.review).toBeUndefined();
    }
  });

  it('emits aggregateRating and at most 10 reviews when count >= 1', () => {
    const reviews = Array.from({ length: 12 }, (_, i) => ({
      author: `U${i}`,
      rating: 4,
      date: '2026-01-01',
      body: i === 0 ? null : 'good',
    }));
    const ld = buildProductJsonLd({ ...base, rating: { value: 4.256, count: 12, reviews } }) as any;
    expect(ld.aggregateRating).toMatchObject({ ratingValue: 4.26, ratingCount: 12 });
    expect(ld.review).toHaveLength(10);
    expect(ld.review[0].reviewBody).toBeUndefined();
    expect(ld.review[1].reviewBody).toBe('good');
    expect(ld.review[1].reviewRating.ratingValue).toBe(4);
  });
});

describe('serializeJsonLd', () => {
  it('escapes < so </script> cannot break out, and round-trips', () => {
    const data = { name: '</script><script>alert(1)</script>' };
    const out = serializeJsonLd(data);
    expect(out).not.toContain('<');
    expect(JSON.parse(out)).toEqual(data);
  });
});

describe('buildBreadcrumbList', () => {
  it('numbers items and localizes urls', () => {
    const ld = buildBreadcrumbList(
      [
        { name: '首页', path: '/' },
        { name: '服饰', path: '/categories/apparel' },
      ],
      origin,
      'zh',
    ) as any;
    expect(ld['@type']).toBe('BreadcrumbList');
    expect(ld.itemListElement.map((i: any) => [i.position, i.item])).toEqual([
      [1, 'https://shop.example/zh'],
      [2, 'https://shop.example/zh/categories/apparel'],
    ]);
  });
});

describe('buildItemList', () => {
  it('lists current-page products with absolute urls and continuous positions', () => {
    const ld = buildItemList([{ name: 'A', path: '/products/a' }, { name: 'B', path: '/products/b' }], origin, 'en', 25) as any;
    expect(ld.numberOfItems).toBe(2);
    expect(ld.itemListElement[0]).toMatchObject({ position: 25, url: 'https://shop.example/products/a' });
    expect(ld.itemListElement[1].position).toBe(26);
  });
});

describe('site JSON-LD', () => {
  it('Organization includes logo only when set', () => {
    const site = { locale: 'en' as const, origin, storeName: 'QIWU' };
    expect(buildOrganizationJsonLd(site)).not.toHaveProperty('logo');
    expect(buildOrganizationJsonLd({ ...site, logoUrl: 'https://shop.example/l.png' })).toHaveProperty('logo', 'https://shop.example/l.png');
  });

  it('WebSite SearchAction targets the localized search with a literal placeholder', () => {
    const en = buildWebSiteJsonLd({ locale: 'en', origin, storeName: 'QIWU' }) as any;
    const zh = buildWebSiteJsonLd({ locale: 'zh', origin, storeName: 'QIWU' }) as any;
    expect(en.potentialAction.target).toBe('https://shop.example/search?q={search_term_string}');
    expect(zh.potentialAction.target).toBe('https://shop.example/zh/search?q={search_term_string}');
    expect(zh.url).toBe('https://shop.example/zh');
  });
});

describe('offerPricesCents', () => {
  const v = (price_cents: number, stock: number) => ({ price_cents, stock });
  it('uses only in-stock variants', () => {
    expect(offerPricesCents([v(500, 0), v(900, 3), v(1200, 1)])).toEqual([900, 1200]);
  });
  it('falls back to all active variants when none is in stock', () => {
    expect(offerPricesCents([v(500, 0), v(900, 0)])).toEqual([500, 900]);
  });
  it('is empty for a simple product', () => {
    expect(offerPricesCents([])).toEqual([]);
  });
  it('drives lowPrice/highPrice', () => {
    const ld = buildProductJsonLd({
      ...base,
      variantPricesCents: offerPricesCents([v(500, 0), v(900, 3), v(1200, 1)]),
    }) as any;
    expect(ld.offers.lowPrice).toBe('9.00');
    expect(ld.offers.highPrice).toBe('12.00');
    expect(ld.offers.offerCount).toBe(2);
  });
});
