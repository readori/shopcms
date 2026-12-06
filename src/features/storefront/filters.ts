// Storefront catalog filters for /products and /categories/<slug> (ADR-002 §3).
//
// Same contract as products/filter.ts: the SQL fragments are FIXED strings
// chosen from a whitelist, every value is BOUND, and one clause serves both the
// list and the count query so the pager can't advertise pages the filter has
// already excluded. Everything here is pure (no bindings), so it is unit-tested
// directly.
//
// Whitelisted query parameters (anything else is ignored, never echoed):
//   min, max  non-negative amounts in MAJOR units (10 or 9.99), with at most the
//             store currency's decimals (none for JPY), converted with its
//             minor-unit scale — so 10 JPY stays 10, not 1000. `min=0` is no
//             filter (every price is >= 0); `max=0` is kept.
//   stock     only the value "in"
//   cat       category slug, repeatable (/products only)

import { currencyDecimals, toMinorUnits, formatMoney } from '../../money';
import { DEFAULT_LOCALE, type Locale } from '../i18n/locales';
import { t } from '../i18n/t';
import type { StorefrontFilterChip as FilterChip, StorefrontFiltersModel } from './models';

export type { StorefrontFiltersModel };

export interface StorefrontFilters {
  /** Major units (may be fractional), inclusive; null = no lower bound. */
  min: number | null;
  /** Major units (may be fractional), inclusive; null = no upper bound. */
  max: number | null;
  inStock: boolean;
  /** Category slugs (descendants are included by the clause). */
  categories: string[];
}

export const NO_FILTERS: StorefrontFilters = { min: null, max: null, inStock: false, categories: [] };

/** Largest accepted bound: keeps `min * 10^decimals` far inside safe integers. */
export const MAX_PRICE_MAJOR = 9_999_999;
/** Cap on `cat` values, bounding both SQL placeholders and URL/cache-key size. */
export const MAX_CATEGORY_FILTERS = 8;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ParseOptions {
  /** `cat` is only meaningful on /products; the category page ignores it. */
  allowCategories: boolean;
  /** Store currency: decides how many decimals a bound may carry. */
  currency: string;
}

/** `12`, `9.99`: digits with at most `decimals` fraction digits. No sign, no exponent. */
function priceBound(raw: string | null, decimals: number): number | null {
  const text = (raw ?? '').trim();
  const fraction = decimals > 0 ? `(?:\\.\\d{1,${decimals}})?` : '';
  if (!new RegExp(`^\\d{1,7}${fraction}$`).test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && n <= MAX_PRICE_MAJOR ? n : null;
}

export function parseStorefrontFilters(
  params: URLSearchParams,
  options: ParseOptions,
): StorefrontFilters {
  const decimals = currencyDecimals(options.currency);
  let min = priceBound(params.get('min'), decimals);
  let max = priceBound(params.get('max'), decimals);
  // A zero floor excludes nothing: treat it as no filter (no chip, no noindex).
  if (min === 0) min = null;
  // An inverted range would match nothing; read it as the range the shopper meant.
  if (min !== null && max !== null && min > max) [min, max] = [max, min];

  const categories: string[] = [];
  if (options.allowCategories) {
    for (const raw of params.getAll('cat')) {
      const slug = raw.trim().toLowerCase();
      if (slug.length <= 80 && SLUG.test(slug) && !categories.includes(slug)) categories.push(slug);
      if (categories.length >= MAX_CATEGORY_FILTERS) break;
    }
  }

  return { min, max, inStock: params.get('stock') === 'in', categories };
}

export function hasStorefrontFilters(f: StorefrontFilters): boolean {
  return f.min !== null || f.max !== null || f.inStock || f.categories.length > 0;
}

/** A WHERE fragment that is either empty or starts with ` AND `, plus its bound values. */
export interface FilterClause {
  sql: string;
  params: Array<string | number>;
}

export const EMPTY_FILTER_CLAUSE: FilterClause = { sql: '', params: [] };

/**
 * A product's effective price and stock follow the card's own rules: with active
 * variants the inventory unit is the variant (cheapest active variant price; in
 * stock when any active variant is), otherwise the product's own columns. The
 * product-level columns of a variant product are not what the card shows, so
 * filtering on them would contradict the card.
 */
const HAS_ACTIVE_VARIANT = `EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.active = 1)`;
export const EFFECTIVE_PRICE_SQL = `COALESCE((SELECT MIN(v.price_cents) FROM product_variants v WHERE v.product_id = p.id AND v.active = 1), p.price_cents)`;
export const IN_STOCK_SQL = `(EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.active = 1 AND v.stock > 0) OR (NOT ${HAS_ACTIVE_VARIANT} AND p.stock > 0))`;

/** The clause for `FROM products p … WHERE p.active = 1<clause>`. */
export function storefrontFilterClause(f: StorefrontFilters, currency: string): FilterClause {
  const parts: string[] = [];
  const params: Array<string | number> = [];

  if (f.min !== null) {
    parts.push(`${EFFECTIVE_PRICE_SQL} >= ?`);
    params.push(toMinorUnits(f.min, currency));
  }
  if (f.max !== null) {
    parts.push(`${EFFECTIVE_PRICE_SQL} <= ?`);
    params.push(toMinorUnits(f.max, currency));
  }
  if (f.inStock) parts.push(IN_STOCK_SQL);
  if (f.categories.length > 0) {
    // N '?' placeholders, N capped at MAX_CATEGORY_FILTERS; descendants included,
    // exactly like /categories/<slug> lists them.
    const placeholders = f.categories.map(() => '?').join(',');
    parts.push(
      `p.id IN (
         SELECT pc.product_id FROM product_categories pc
          WHERE pc.category_id IN (
            WITH RECURSIVE sub(id) AS (
              SELECT id FROM categories WHERE slug IN (${placeholders})
              UNION ALL
              SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id
            )
            SELECT id FROM sub
          )
       )`,
    );
    params.push(...f.categories);
  }

  return parts.length ? { sql: ` AND ${parts.join(' AND ')}`, params } : EMPTY_FILTER_CLAUSE;
}

// ── URLs ─────────────────────────────────────────────────────────────────────

export interface ListQuery {
  sort?: string;
  dir?: string;
  page?: number;
}

/**
 * Build a catalog URL from sort/page state plus the active filters. Parameter
 * order is fixed (sort, dir, filters, page) so equivalent states share one URL —
 * one edge-cache key — and, with no filters, it is exactly what queryHref gave.
 */
export function listHref(
  base: string,
  list: ListQuery,
  filters: StorefrontFilters = NO_FILTERS,
): string {
  const sp = new URLSearchParams();
  if (list.sort) sp.set('sort', list.sort);
  if (list.dir) sp.set('dir', list.dir);
  for (const slug of filters.categories) sp.append('cat', slug);
  if (filters.min !== null) sp.set('min', String(filters.min));
  if (filters.max !== null) sp.set('max', String(filters.max));
  if (filters.inStock) sp.set('stock', 'in');
  if (list.page !== undefined && list.page > 1) sp.set('page', String(list.page));
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}

// ── Model ────────────────────────────────────────────────────────────────────

export interface BuildFiltersModelInput {
  base: string;
  sort: string;
  dir: 'asc' | 'desc';
  filters: StorefrontFilters;
  currency: string;
  resultCount: number;
  /** All categories to offer (flattened, depth-tagged); omit on category pages. */
  categoryOptions?: Array<{ slug: string; name: string; depth: number }>;
  locale?: Locale;
}

/** Default sort omitted from URLs so the unsorted view keeps its bare path. */
function sortState(sort: string, dir: 'asc' | 'desc'): { sort?: string; dir?: string } {
  return { sort: sort === 'newest' ? undefined : sort, dir: dir === 'desc' ? undefined : dir };
}

export function priceChipLabel(
  f: Pick<StorefrontFilters, 'min' | 'max'>,
  currency: string,
  locale: Locale,
): string {
  const fmt = (major: number) => formatMoney(toMinorUnits(major, currency), currency);
  if (f.min !== null && f.max !== null) {
    return t(locale, 'filter.price.range', { min: fmt(f.min), max: fmt(f.max) });
  }
  if (f.min !== null) return t(locale, 'filter.price.min', { min: fmt(f.min) });
  return t(locale, 'filter.price.max', { max: fmt(f.max ?? 0) });
}

export function buildFiltersModel(input: BuildFiltersModelInput): StorefrontFiltersModel {
  const { base, filters, currency, locale = DEFAULT_LOCALE } = input;
  const list = sortState(input.sort, input.dir);
  const href = (f: StorefrontFilters) => listHref(base, list, f);
  const remove = (label: string) => t(locale, 'filter.remove', { label });
  const names = new Map((input.categoryOptions ?? []).map((c) => [c.slug, c.name]));

  const chips: FilterChip[] = [];
  for (const slug of filters.categories) {
    const label = names.get(slug) ?? slug;
    chips.push({
      key: `cat:${slug}`,
      label,
      ariaLabel: remove(label),
      removeHref: href({ ...filters, categories: filters.categories.filter((s) => s !== slug) }),
    });
  }
  if (filters.min !== null || filters.max !== null) {
    const label = priceChipLabel(filters, currency, locale);
    chips.push({
      key: 'price',
      label,
      ariaLabel: remove(label),
      removeHref: href({ ...filters, min: null, max: null }),
    });
  }
  if (filters.inStock) {
    const label = t(locale, 'filter.inStock');
    chips.push({
      key: 'stock',
      label,
      ariaLabel: remove(label),
      removeHref: href({ ...filters, inStock: false }),
    });
  }

  const hidden: Array<{ name: string; value: string }> = [];
  if (list.sort) hidden.push({ name: 'sort', value: list.sort });
  if (list.dir) hidden.push({ name: 'dir', value: list.dir });

  return {
    action: base,
    active: hasStorefrontFilters(filters),
    resultCount: input.resultCount,
    chips,
    clearHref: hasStorefrontFilters(filters) ? href(NO_FILTERS) : null,
    categories: (input.categoryOptions ?? []).map((c) => ({
      value: c.slug,
      label: c.name,
      checked: filters.categories.includes(c.slug),
      depth: c.depth,
    })),
    price: {
      min: filters.min === null ? '' : String(filters.min),
      max: filters.max === null ? '' : String(filters.max),
      currency: currency.toUpperCase(),
    },
    inStock: filters.inStock,
    hidden,
  };
}
