import { currencyDecimals, toMajorUnits } from '../../money';
import { HTML_LANG, type Locale } from '../i18n/locales';
import { pathInLocale } from '../i18n/href';

/**
 * Pure JSON-LD builders (ADR-002 §6). No D1, no request context, no Cloudflare
 * runtime: callers pass everything in, so each shape is unit-testable and a
 * template can never decide what gets advertised to search engines.
 *
 * Every builder returns a plain object; `serializeJsonLd` turns it into the
 * string that goes inside `<script type="application/ld+json">`.
 */

export type JsonLd = Record<string, unknown>;

/**
 * Serialize for embedding in a script tag. `<` is escaped so a product name
 * containing `</script>` (or `<!--`) cannot break out of the element; JSON
 * parsers read `<` back as `<`. U+2028/2029 are escaped for older parsers.
 */
export function serializeJsonLd(data: JsonLd): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Absolute, localized URL of an unprefixed storefront path. */
export function localizedUrl(origin: string, path: string, locale: Locale): string {
  return new URL(pathInLocale(path, locale), origin).href;
}

// ── Product ──────────────────────────────────────────────────────────────────

export interface ReviewInput {
  author: string;
  rating: number;
  /** ISO date (YYYY-MM-DD or full timestamp). */
  date: string;
  body: string | null;
}

export interface RatingInput {
  /** Average rating, 1–5. */
  value: number;
  /** Number of ratings behind `value`. Nothing is emitted below 1. */
  count: number;
  reviews?: ReviewInput[];
}

export interface ProductJsonLdInput {
  locale: Locale;
  origin: string;
  storeName: string;
  /** Unprefixed product path, e.g. `/products/sample-tee`. */
  path: string;
  name: string;
  /** Plain text, already localized by the loader. */
  description: string | null;
  sku: string;
  /** Absolute image URLs, primary first. */
  images: string[];
  currency: string;
  /** Selling price of the product when it has no variants. */
  priceCents: number;
  /** Selling prices of the active variants; empty = a simple product. */
  variantPricesCents: number[];
  inStock: boolean;
  rating?: RatingInput;
}

const MAX_REVIEWS = 10;

/**
 * Prices behind the AggregateOffer: the in-stock active variants only, so
 * lowPrice/highPrice describe what can actually be bought now. When nothing is
 * in stock the offer is OutOfStock anyway, and the range falls back to every
 * active variant instead of vanishing.
 */
export function offerPricesCents(variants: Array<{ price_cents: number; stock: number }>): number[] {
  const inStock = variants.filter((v) => v.stock > 0);
  return (inStock.length > 0 ? inStock : variants).map((v) => v.price_cents);
}

function money(cents: number, currency: string): string {
  return toMajorUnits(cents, currency).toFixed(currencyDecimals(currency));
}

export function buildProductJsonLd(input: ProductJsonLdInput): JsonLd {
  const url = localizedUrl(input.origin, input.path, input.locale);
  const currency = input.currency.toUpperCase();
  const availability = input.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';

  const prices = input.variantPricesCents;
  const offers: JsonLd =
    prices.length > 0
      ? {
          '@type': 'AggregateOffer',
          lowPrice: money(Math.min(...prices), currency),
          highPrice: money(Math.max(...prices), currency),
          offerCount: prices.length,
          priceCurrency: currency,
          availability,
          url,
        }
      : {
          '@type': 'Offer',
          price: money(input.priceCents, currency),
          priceCurrency: currency,
          availability,
          url,
        };

  const data: JsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: input.name,
    inLanguage: HTML_LANG[input.locale],
    url,
    ...(input.description ? { description: input.description } : {}),
    sku: input.sku,
    brand: { '@type': 'Brand', name: input.storeName },
    image: input.images,
    offers,
  };

  // Ratings only ever come from real data: nothing is emitted for count < 1,
  // a non-finite value, or a missing input.
  const rating = input.rating;
  if (rating && rating.count >= 1 && Number.isFinite(rating.value)) {
    data.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(rating.value.toFixed(2)),
      ratingCount: rating.count,
      bestRating: 5,
      worstRating: 1,
    };
    const reviews = (rating.reviews ?? []).slice(0, MAX_REVIEWS);
    if (reviews.length > 0) {
      data.review = reviews.map((review) => ({
        '@type': 'Review',
        author: { '@type': 'Person', name: review.author },
        ...(review.date ? { datePublished: review.date } : {}),
        reviewRating: {
          '@type': 'Rating',
          ratingValue: review.rating,
          bestRating: 5,
          worstRating: 1,
        },
        ...(review.body ? { reviewBody: review.body } : {}),
      }));
    }
  }
  return data;
}

// ── Breadcrumbs, lists, site info ────────────────────────────────────────────

export interface Crumb {
  name: string;
  /** Unprefixed path; localized here. */
  path: string;
}

export function buildBreadcrumbList(crumbs: Crumb[], origin: string, locale: Locale): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: localizedUrl(origin, crumb.path, locale),
    })),
  };
}

export interface ItemListEntry {
  name: string;
  /** Unprefixed path, e.g. `/products/beanie`. */
  path: string;
}

/**
 * The products on the current page of a category. `startPosition` keeps
 * positions continuous across pages (page 2 of 24 starts at 25).
 */
export function buildItemList(
  entries: ItemListEntry[],
  origin: string,
  locale: Locale,
  startPosition = 1,
): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    numberOfItems: entries.length,
    itemListElement: entries.map((entry, index) => ({
      '@type': 'ListItem',
      position: startPosition + index,
      name: entry.name,
      url: localizedUrl(origin, entry.path, locale),
    })),
  };
}

export interface SiteJsonLdInput {
  locale: Locale;
  origin: string;
  storeName: string;
  /** Absolute logo URL, when the store has uploaded one. */
  logoUrl?: string | null;
}

export function buildOrganizationJsonLd(input: SiteJsonLdInput): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: input.storeName,
    url: localizedUrl(input.origin, '/', input.locale),
    ...(input.logoUrl ? { logo: input.logoUrl } : {}),
  };
}

export function buildWebSiteJsonLd(input: SiteJsonLdInput): JsonLd {
  const search = localizedUrl(input.origin, '/search', input.locale);
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: input.storeName,
    url: localizedUrl(input.origin, '/', input.locale),
    inLanguage: HTML_LANG[input.locale],
    potentialAction: {
      '@type': 'SearchAction',
      // The placeholder must stay literal; URL would percent-encode the braces.
      target: `${search}?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };
}
