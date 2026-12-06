import {
  DEFAULT_LOCALE,
  isLocalizablePath,
  localePrefix,
  stripLocalePrefix,
  type Locale,
} from './locales';

/**
 * Add the locale prefix to a site-internal link (ADR-001 §3).
 *
 * Left untouched: external and protocol-relative URLs, non-http schemes,
 * fragment-only and query-only hrefs, relative paths, anything already
 * prefixed, `/_astro`, `/images`, `/api`, `/admin`, `/cdn-cgi`, `/licenses`,
 * static files (a last segment with an extension), and any path that is not on
 * the storefront allowlist. Query string and hash are preserved.
 *
 * `origin` makes an absolute same-origin URL count as internal (used for
 * `Location` headers); the result keeps the origin.
 */
const EXCLUDED_ROOTS = ['/_astro', '/images', '/api', '/admin', '/cdn-cgi', '/licenses'];

function isExcludedRoot(path: string): boolean {
  return EXCLUDED_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

export function localizeHref(href: string, locale: Locale, origin?: string): string {
  if (locale === DEFAULT_LOCALE) return href;
  let head = '';
  let rest = href;
  if (origin && href.startsWith(`${origin}/`)) {
    head = origin;
    rest = href.slice(origin.length);
  } else if (origin && href === origin) {
    return `${origin}${localePrefix(locale)}`;
  }
  if (!rest.startsWith('/') || rest.startsWith('//')) return href;

  const cut = rest.search(/[?#]/);
  const path = cut === -1 ? rest : rest.slice(0, cut);
  const suffix = cut === -1 ? '' : rest.slice(cut);

  if (stripLocalePrefix(path).prefixed) return href;
  if (isExcludedRoot(path)) return href;
  const last = path.slice(path.lastIndexOf('/') + 1);
  if (/\.[A-Za-z0-9]+$/.test(last)) return href;
  if (!isLocalizablePath(path)) return href;

  const prefixed = path === '/' ? localePrefix(locale) : `${localePrefix(locale)}${path}`;
  return `${head}${prefixed}${suffix}`;
}

/**
 * The URL of `path` in `locale`, for hreflang/canonical/switch links. `path`
 * is the unprefixed path; the query is not carried (matches canonical).
 */
export function pathInLocale(path: string, locale: Locale): string {
  const prefix = localePrefix(locale);
  if (!prefix) return path;
  return path === '/' ? prefix : `${prefix}${path}`;
}
