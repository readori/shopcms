import type { D1Database } from '@cloudflare/workers-types';
import { listCatalogProducts, countCatalogProducts } from '../products/db';
import { listCategories, childrenOf, buildTree, flattenTree } from '../categories/db';
import { storeOrderByClause, parseStoreSortQuery, STORE_SORTS } from '../products/sort';
import { MAX_PUBLIC_PAGE, paginate } from '../../pagination';
import {
  NO_FILTERS,
  buildFiltersModel,
  listHref,
  parseStorefrontFilters,
  storefrontFilterClause,
  EMPTY_FILTER_CLAUSE,
  type StorefrontFilters,
} from './filters';
import { addCacheTags, productCacheTags } from '../cache/tags';
import type { ImageDelivery } from '../products/image';
import { buildProductCard } from './productCard';
import { DEFAULT_LOCALE, type Locale } from '../i18n/locales';
import { t } from '../i18n/t';
import type {
  CatalogPageModel,
  StorefrontPaginationItem,
  StorefrontPaginationModel,
  StorefrontSortModel,
} from './models';

/**
 * The catalog loader.
 *
 * Everything a catalog template must not do lives here: parsing and bounding
 * query input, reading D1, tagging the response for cache invalidation, and
 * constructing URLs that keep the catalog's query semantics intact. The template
 * receives a finished model and decides only how it looks.
 */

const PAGE_SIZE = 24;

/** Matches the card slot in the default three-column grid. */
const CARD_SIZES = '(min-width: 1024px) 352px, calc(50vw - 36px)';

/**
 * Sort links deliberately drop `page`: changing the ordering while holding page
 * 7 lands the shopper in the middle of a list they have not seen.
 *
 * They always carry an explicit `sort` and `dir`, including the defaults — so
 * the default option links to `?sort=newest&dir=desc` rather than to the bare
 * path. That is pre-existing behavior, preserved here deliberately; the bare
 * path renders the same list, which is a duplicate-URL question worth revisiting
 * separately rather than changing inside an extraction.
 */
export function buildSortModel(
  base: string,
  sort: string,
  dir: 'asc' | 'desc',
  locale: Locale = DEFAULT_LOCALE,
  filters: StorefrontFilters = NO_FILTERS,
): StorefrontSortModel {
  return {
    options: STORE_SORTS.map((option) => {
      const current = sort === option.sort;
      // Re-clicking the active field flips it; an inactive field applies its own
      // natural direction (price ascending, newest descending).
      const nextDir = current ? (dir === 'asc' ? 'desc' : 'asc') : option.dir;
      return {
        label: t(locale, SORT_LABEL_KEYS[option.sort] ?? 'sort.newest'),
        href: listHref(base, { sort: option.sort, dir: nextDir }, filters),
        current,
        direction: current ? dir : null,
      };
    }),
  };
}

const SORT_LABEL_KEYS: Record<string, 'sort.newest' | 'sort.price' | 'sort.name'> = {
  newest: 'sort.newest',
  price: 'sort.price',
  name: 'sort.name',
};

/** Compact page list with gaps, e.g. 1 … 4 5 6 … 20. */
function windowed(current: number, total: number): (number | null)[] {
  const keep = new Set<number>([1, total, current, current - 1, current + 1]);
  const pages = [...keep].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  let previous = 0;
  for (const page of pages) {
    if (page - previous > 1) out.push(null);
    out.push(page);
    previous = page;
  }
  return out;
}

export function buildPaginationModel(
  base: string,
  page: number,
  totalPages: number,
  sort: string,
  dir: 'asc' | 'desc',
  filters: StorefrontFilters = NO_FILTERS,
): StorefrontPaginationModel {
  // Defaults are omitted from the query so page 1 of the default sort is the
  // bare path — the same URL the canonical points at. Active filters ride along
  // on every page link (and are dropped by the sort/clear links' own rules).
  const hrefFor = (target: number) =>
    listHref(
      base,
      {
        sort: sort === 'newest' ? undefined : sort,
        dir: dir === 'desc' ? undefined : dir,
        page: target,
      },
      filters,
    );

  const items: StorefrontPaginationItem[] =
    totalPages > 1
      ? windowed(page, totalPages).map((target) => ({
          page: target,
          href: target === null ? null : hrefFor(target),
          current: target === page,
        }))
      : [];

  return {
    page,
    totalPages,
    prevHref: page > 1 ? hrefFor(page - 1) : null,
    nextHref: page < totalPages ? hrefFor(page + 1) : null,
    items,
  };
}

export interface CatalogPageOptions {
  /** The path currently rendering — sort and page links stay on it, so the
   *  catalog works at both `/` and `/products` without hardcoding either. */
  base: string;
  searchParams: URLSearchParams;
  /** Response headers, so product cache tags are attached where they belong. */
  responseHeaders: Headers;
  imageBaseUrl: string;
  delivery: ImageDelivery | undefined;
  /** The store's configured currency, for price display. */
  currency: string;
  eyebrow: string;
  heading: string;
  /** Render language; defaults to English. */
  locale?: Locale;
  /** Offer filters (`/products` only). Off for `/`, where `min`/`max`/`stock`/`cat`
   *  are ignored like any other unknown parameter. */
  enableFilters?: boolean;
}

export async function loadCatalogPage(
  db: D1Database,
  options: CatalogPageOptions,
): Promise<CatalogPageModel> {
  const { sort, dir } = parseStoreSortQuery(
    options.searchParams.get('sort'),
    options.searchParams.get('dir'),
  );
  const order = storeOrderByClause(sort, dir);
  const locale = options.locale ?? DEFAULT_LOCALE;

  const filters = options.enableFilters
    ? parseStorefrontFilters(options.searchParams, {
        allowCategories: true,
        currency: options.currency,
      })
    : NO_FILTERS;
  const clause = options.enableFilters
    ? storefrontFilterClause(filters, options.currency)
    : EMPTY_FILTER_CLAUSE;

  const [total, categories] = await Promise.all([
    countCatalogProducts(db, clause),
    listCategories(db, locale),
  ]);
  const { page, offset, totalPages } = paginate(
    options.searchParams,
    total,
    PAGE_SIZE,
    MAX_PUBLIC_PAGE,
  );
  const products = await listCatalogProducts(db, PAGE_SIZE, offset, order, locale, clause);

  addCacheTags(
    options.responseHeaders,
    productCacheTags(products.map((product) => product.public_id)),
  );

  return {
    locale,
    eyebrow: options.eyebrow,
    heading: options.heading,
    categories: childrenOf(categories, null).map((category) => ({
      text: category.name,
      href: `/categories/${category.slug}`,
    })),
    products: products.map((product, index) =>
      buildProductCard(product, {
        baseUrl: options.imageBaseUrl,
        delivery: options.delivery,
        currency: options.currency,
        sizes: CARD_SIZES,
        // Only the first card is the page's likely LCP image.
        priority: index === 0,
      }),
    ),
    sort: buildSortModel(options.base, sort, dir, locale, filters),
    pagination: buildPaginationModel(options.base, page, totalPages, sort, dir, filters),
    ...(options.enableFilters
      ? {
          filters: buildFiltersModel({
            base: options.base,
            sort,
            dir,
            filters,
            currency: options.currency,
            resultCount: total,
            categoryOptions: flattenTree(buildTree(categories)).map((c) => ({
              slug: c.slug,
              name: c.name,
              depth: c.depth,
            })),
            locale,
          }),
        }
      : {}),
  };
}
