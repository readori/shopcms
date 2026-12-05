/**
 * Locale definitions and URL-prefix handling (ADR-001).
 *
 * Pure: no runtime bindings, safe for unit tests, controls and templates.
 * `en` is the default and lives at the root; every other locale lives under
 * `/<locale>`.
 */
export const LOCALES = ['en', 'zh'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Non-default locales, i.e. the ones that carry a URL prefix. */
export const PREFIXED_LOCALES = LOCALES.filter((l) => l !== DEFAULT_LOCALE);

/** BCP 47 tag for `<html lang>` and `hreflang`. */
export const HTML_LANG: Record<Locale, string> = { en: 'en', zh: 'zh-Hans' };
export const HREFLANG: Record<Locale, string> = HTML_LANG;
export const OG_LOCALE: Record<Locale, string> = { en: 'en_US', zh: 'zh_CN' };
/** Label for the language switch: names the OTHER language, in that language. */
export const LOCALE_SWITCH_LABEL: Record<Locale, string> = { en: 'EN', zh: '中文' };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Read the locale the middleware resolved; anything unexpected is the default. */
export function getLocale(locals: { locale?: unknown } | undefined | null): Locale {
  return isLocale(locals?.locale) ? locals.locale : DEFAULT_LOCALE;
}

/** `/zh` for zh, '' for the default locale. */
export function localePrefix(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? '' : `/${locale}`;
}

export interface StrippedLocale {
  locale: Locale;
  /** Path without the locale prefix; '/' for a bare `/zh`. */
  path: string;
  /** True when a locale prefix was present and removed. */
  prefixed: boolean;
}

/**
 * Split a pathname into locale and the underlying path. Case-sensitive and
 * segment-exact: `/zh` and `/zh/...` are prefixed; `/zhx`, `/ZH/...` are not.
 * Does not validate the remainder — see isLocalizablePath.
 */
export function stripLocalePrefix(pathname: string): StrippedLocale {
  for (const locale of PREFIXED_LOCALES) {
    const prefix = `/${locale}`;
    if (pathname === prefix) return { locale, path: '/', prefixed: true };
    if (pathname.startsWith(`${prefix}/`)) {
      return { locale, path: pathname.slice(prefix.length), prefixed: true };
    }
  }
  return { locale: DEFAULT_LOCALE, path: pathname, prefixed: false };
}

const EXACT = new Set([
  '/',
  '/products',
  '/categories',
  '/search',
  '/cart',
  '/checkout',
  '/account',
  // Storefront pages reached from the cart / buy-now flow. ADR §2 lists
  // `checkout*`; these are the same funnel and must not bounce to English.
  '/express',
  '/payment-setup',
  '/404',
]);
const PREFIXES = [
  '/products/',
  '/categories/',
  '/pages/',
  '/checkout/',
  '/account/',
  '/order/',
  '/pay/',
  '/partials/',
];

/**
 * ADR-001 §2 allowlist: storefront pages only. Everything else (admin, api,
 * images, static files, sitemap, ...) is NOT localizable, so `/zh/admin` and
 * friends are 404s rather than aliases of protected routes.
 *
 * Deliberately strict about shape: a path with an empty segment (`//`), a dot
 * segment, a backslash, or an encoded slash/dot/backslash is rejected outright,
 * so no clever spelling can smuggle a different route through the strip.
 */
export function isLocalizablePath(path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (path.includes('//') || path.includes('\\')) return false;
  if (/(^|\/)\.\.?(\/|$)/.test(path)) return false;
  // %25 rejects double-encoding (`%252e`, `%2561`), which a later decode would
  // turn into the single-encoded forms rejected here.
  if (/%(25|2f|5c|2e)/i.test(path)) return false;
  // astro.config leaves trailingSlash at 'ignore', so `/products/` is served like
  // `/products`; the zh twin mirrors that rather than 404ing.
  const bare = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  if (EXACT.has(bare)) return true;
  return PREFIXES.some((prefix) => bare.startsWith(prefix) && bare.length > prefix.length);
}
