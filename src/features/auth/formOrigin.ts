import { isAccessToken } from '../ids/token';

const FORM_CONTENT_TYPES = [
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hasFormContentType(contentType: string | null): boolean {
  const value = contentType?.toLowerCase() ?? '';
  return FORM_CONTENT_TYPES.some((type) => value.includes(type));
}

function isCapabilityPayPath(pathname: string): boolean {
  if (!pathname.startsWith('/pay/')) return false;
  const token = pathname.slice('/pay/'.length);
  return !token.includes('/') && isAccessToken(token);
}

/**
 * Provider callbacks (`/api/webhook`, `/api/webhook/<rail>`) are POSTed by the
 * provider's servers, never by a browser, so they carry no matching Origin —
 * Alipay and OpenNode post form-encoded bodies, which the form guard would 403.
 * They are not cookie-authenticated; every one proves itself with a provider
 * signature (or, for Lightning, a re-query) inside the handler.
 */
function isProviderCallbackPath(pathname: string): boolean {
  return pathname === '/api/webhook' || /^\/api\/webhook\/[a-z]+$/.test(pathname);
}

/**
 * Astro's origin guard, with two narrow compatibility exceptions.
 *
 * A new-style /pay/otk_… URL is itself a 128-bit bearer capability and does
 * not use cookie-authenticated authority. Its form may therefore work in
 * privacy-focused clients that omit or rewrite Origin. Every other form-like
 * mutation retains Astro's same-origin rule.
 */
export function isForbiddenFormOrigin(request: Request, url: URL): boolean {
  if (SAFE_METHODS.has(request.method)) return false;

  const originMatches = request.headers.get('origin') === url.origin;
  if (!request.headers.has('content-type')) return !originMatches;
  if (!hasFormContentType(request.headers.get('content-type'))) return false;
  if (originMatches) return false;

  if (request.method === 'POST' && isProviderCallbackPath(url.pathname)) return false;
  return !(request.method === 'POST' && isCapabilityPayPath(url.pathname));
}
