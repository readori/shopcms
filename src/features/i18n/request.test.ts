import { describe, expect, it } from 'vitest';
import { isProtected } from '../auth/protectedPath';
import { responseCacheControl } from '../cache/public';
import { responseCacheTags } from '../cache/tags';
import { isForbiddenFormOrigin } from '../auth/formOrigin';
import {
  localeFromReferer,
  localizeLocation,
  resolveLocaleRequest,
  strippedUrl,
} from './request';

describe('resolveLocaleRequest', () => {
  it('passes unprefixed paths through untouched', () => {
    expect(resolveLocaleRequest('/products/x')).toEqual({
      kind: 'passthrough',
      locale: 'en',
      path: '/products/x',
    });
    expect(resolveLocaleRequest('/admin')).toMatchObject({ kind: 'passthrough', path: '/admin' });
  });

  it('rewrites /zh to the home page and /zh/... to the stripped path', () => {
    expect(resolveLocaleRequest('/zh')).toEqual({ kind: 'rewrite', locale: 'zh', path: '/' });
    expect(resolveLocaleRequest('/zh/')).toEqual({ kind: 'rewrite', locale: 'zh', path: '/' });
    expect(resolveLocaleRequest('/zh/products/x')).toEqual({
      kind: 'rewrite',
      locale: 'zh',
      path: '/products/x',
    });
    expect(resolveLocaleRequest('/zh/search')).toMatchObject({ kind: 'rewrite', path: '/search' });
  });

  it('does not treat /zhx as a prefix', () => {
    expect(resolveLocaleRequest('/zhx')).toEqual({
      kind: 'passthrough',
      locale: 'en',
      path: '/zhx',
    });
  });

  // The security property: whatever spelling is used, a prefixed request either
  // 404s before the gate or is served as a path that is NOT behind the admin gate.
  it.each([
    '/zh/admin',
    '/zh/admin/',
    '/zh/admin/login',
    '/zh/admin/setup',
    '/zh/api/admin/x',
    '/zh/api/admin',
    '/zh/api/products',
    '/zh/api/cart',
    '/zh/images/a.png',
    '/zh/_astro/x.js',
    '/zh//admin',
    '/zh///api/admin/x',
    '/zh/%61dmin',
    '/zh/%61pi/admin/x',
    '/zh/products/../admin',
    '/zh/products/%2e%2e/admin',
    '/zh/products/..%2fadmin',
    '/zh/products%2f..%2fadmin',
    '/zh/pay/..\\admin',
    '/zh/zh/admin',
    '/zh/products/%252e%252e/admin',
    '/zh/%2561dmin',
    '/zh/sitemap.xml',
  ])('%s never reaches a protected route', (pathname) => {
    const result = resolveLocaleRequest(pathname);
    if (result.kind === 'not-found') {
      expect(result.kind).toBe('not-found');
    } else {
      expect(isProtected(result.path)).toBe(false);
      expect(result.path.startsWith('/admin')).toBe(false);
      expect(result.path.startsWith('/api/')).toBe(false);
    }
  });

  it.each(['/zh/admin', '/zh/admin/login', '/zh/api/admin/x', '/zh//admin', '/zh/%61dmin'])(
    '%s is a 404',
    (pathname) => {
      expect(resolveLocaleRequest(pathname).kind).toBe('not-found');
    },
  );

  it('treats /ZH/admin as an ordinary, unprefixed path (no route matches it)', () => {
    const result = resolveLocaleRequest('/ZH/admin');
    expect(result).toEqual({ kind: 'passthrough', locale: 'en', path: '/ZH/admin' });
    expect(isProtected(result.path)).toBe(false);
  });

  it('still lets the gate protect the unprefixed admin', () => {
    expect(isProtected(resolveLocaleRequest('/admin/login').path)).toBe(true);
    expect(isProtected(resolveLocaleRequest('/api/admin/x').path)).toBe(true);
  });
});

describe('cache policy on the stripped path', () => {
  const paths = ['/products/x', '/', '/search', '/categories/a', '/pages/p', '/cart', '/order/t'];

  it.each(paths)('%s: zh and en get identical cache headers and tags', (path) => {
    const zhPath = resolveLocaleRequest(path === '/' ? '/zh' : `/zh${path}`).path;
    expect(zhPath).toBe(path);
    for (const status of [200, 301, 404]) {
      expect(responseCacheControl(zhPath, status, null)).toBe(
        responseCacheControl(path, status, null),
      );
      expect(responseCacheTags(zhPath, status)).toEqual(responseCacheTags(path, status));
    }
  });

  it('/zh/products/x is shared-cacheable and tagged like /products/x', () => {
    const { path } = resolveLocaleRequest('/zh/products/x');
    expect(responseCacheControl(path, 200, null)).toBe('public, max-age=0, s-maxage=600');
    expect(responseCacheTags(path, 200)).toEqual(['shell', 'catalog']);
  });

  it('keeps private pages private under the prefix', () => {
    const { path } = resolveLocaleRequest('/zh/cart');
    expect(responseCacheControl(path, 200, null)).toBe('private, no-store');
  });
});

describe('localeFromReferer', () => {
  const origin = 'https://shop.example';

  it('reads zh from a same-origin referer on cart/checkout posts', () => {
    expect(localeFromReferer('POST', '/api/cart', `${origin}/zh/products/x`, origin)).toBe('zh');
    expect(localeFromReferer('POST', '/api/checkout', `${origin}/zh/cart`, origin)).toBe('zh');
    expect(localeFromReferer('POST', '/api/cart', `${origin}/zh`, origin)).toBe('zh');
  });

  it('ignores everything else', () => {
    expect(localeFromReferer('POST', '/api/cart', `${origin}/products/x`, origin)).toBe('en');
    expect(localeFromReferer('GET', '/api/cart', `${origin}/zh/cart`, origin)).toBe('en');
    expect(localeFromReferer('POST', '/api/admin/x', `${origin}/zh/cart`, origin)).toBe('en');
    expect(localeFromReferer('POST', '/api/cart', 'https://evil.example/zh/cart', origin)).toBe('en');
    expect(localeFromReferer('POST', '/api/cart', `${origin}/zh/admin`, origin)).toBe('en');
    expect(localeFromReferer('POST', '/api/cart', null, origin)).toBe('en');
    // the review form posts from /zh/order/<token>: its redirect and the stored locale follow
    expect(localeFromReferer('POST', '/api/reviews', `${origin}/zh/order/otk_x`, origin)).toBe('zh');
    expect(localeFromReferer('POST', '/api/cart', 'not a url', origin)).toBe('en');
  });
});

describe('localizeLocation', () => {
  const origin = 'https://shop.example';

  it('prefixes relative and same-origin storefront redirects', () => {
    expect(localizeLocation('/cart', 'zh', origin)).toBe('/zh/cart');
    expect(localizeLocation('/order/otk_1', 'zh', origin)).toBe('/zh/order/otk_1');
    expect(localizeLocation(`${origin}/pay/otk_1`, 'zh', origin)).toBe(`${origin}/zh/pay/otk_1`);
    expect(localizeLocation('/products/x?error=Sold+out', 'zh', origin)).toBe(
      '/zh/products/x?error=Sold+out',
    );
  });

  it('leaves admin, api and external redirects alone', () => {
    expect(localizeLocation('/admin/setup', 'zh', origin)).toBe('/admin/setup');
    expect(localizeLocation('https://checkout.stripe.com/c/pay/x', 'zh', origin)).toBe(
      'https://checkout.stripe.com/c/pay/x',
    );
    expect(localizeLocation('/api/webhook/x', 'zh', origin)).toBe('/api/webhook/x');
  });
});

describe('origin check on the stripped URL', () => {
  const token = 'otk_' + 'A'.repeat(22);
  const post = (origin?: string) =>
    new Request('https://shop.example/x', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(origin ? { origin } : {}),
      },
    });

  it('keeps the /pay/<token> no-Origin exemption under the zh prefix', () => {
    const raw = new URL(`https://shop.example/zh/pay/${token}`);
    const path = resolveLocaleRequest(raw.pathname).path;
    expect(isForbiddenFormOrigin(post(), raw)).toBe(true); // the bug: raw URL misses it
    expect(isForbiddenFormOrigin(post(), strippedUrl(raw, path))).toBe(false);
  });

  it('still rejects cross-site posts to other zh routes', () => {
    const raw = new URL('https://shop.example/zh/cart');
    const url = strippedUrl(raw, '/cart');
    expect(url.origin).toBe(raw.origin);
    expect(isForbiddenFormOrigin(post('https://evil.example'), url)).toBe(true);
    expect(isForbiddenFormOrigin(post('https://shop.example'), url)).toBe(false);
  });

  it('carries the query string', () => {
    expect(strippedUrl(new URL('https://shop.example/zh/search?q=a'), '/search').search).toBe('?q=a');
  });
});
