import { localizeHref } from './href';
import {
  DEFAULT_LOCALE,
  isLocalizablePath,
  stripLocalePrefix,
  type Locale,
} from './locales';

/**
 * The pure routing decision behind the locale middleware (ADR-001 §2).
 *
 *  - no prefix                → serve as-is, default locale
 *  - prefix + storefront path → serve the STRIPPED path in that locale
 *  - prefix + anything else   → 404 before any gate, so `/zh/admin`, `/zh/api/..`
 *                               and every odd spelling can never alias a route
 *
 * Everything downstream (admin gate, CSRF check, cache policy, cache tags) must
 * use `path`, never the raw pathname.
 */
export type LocaleRequest =
  | { kind: 'passthrough'; locale: Locale; path: string }
  | { kind: 'rewrite'; locale: Locale; path: string }
  | { kind: 'not-found'; locale: Locale; path: string };

export function resolveLocaleRequest(pathname: string): LocaleRequest {
  const stripped = stripLocalePrefix(pathname);
  if (!stripped.prefixed) return { kind: 'passthrough', locale: DEFAULT_LOCALE, path: pathname };
  if (!isLocalizablePath(stripped.path)) {
    return { kind: 'not-found', locale: stripped.locale, path: stripped.path };
  }
  return { kind: 'rewrite', locale: stripped.locale, path: stripped.path };
}

/**
 * The request URL as the unprefixed route sees it. Origin-sensitive checks
 * (isForbiddenFormOrigin's `/pay/<token>` exemption) must judge THIS, not the
 * raw `/zh/pay/...` URL, or the prefix changes their verdict.
 */
export function strippedUrl(url: URL, path: string): URL {
  return new URL(`${path}${url.search}`, url);
}

/** Storefront POST endpoints whose redirects (and stored locale) follow the shopper's language. */
const LOCALE_AWARE_POSTS = new Set(['/api/cart', '/api/checkout', '/api/reviews']);

/**
 * `/api/cart` and `/api/checkout` are not localizable URLs, so the language of a
 * form post is read from its same-origin Referer (`/zh/products/x` → zh). Only
 * affects the prefix on the redirect `Location`; a forged or missing Referer
 * just yields an unprefixed redirect.
 */
export function localeFromReferer(
  method: string,
  path: string,
  referer: string | null,
  origin: string,
): Locale {
  if (method !== 'POST' || !LOCALE_AWARE_POSTS.has(path) || !referer) return DEFAULT_LOCALE;
  try {
    const url = new URL(referer);
    if (url.origin !== origin) return DEFAULT_LOCALE;
    const stripped = stripLocalePrefix(url.pathname);
    return stripped.prefixed && isLocalizablePath(stripped.path) ? stripped.locale : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** Localize a redirect target. Relative and same-origin absolute URLs only. */
export function localizeLocation(location: string, locale: Locale, origin: string): string {
  return localizeHref(location, locale, origin);
}
