import { describe, expect, it } from 'vitest';
import { isForbiddenFormOrigin } from './formOrigin';
import { resolveLocaleRequest, strippedUrl } from '../i18n/request';

const URL = new globalThis.URL('https://shop.example/pay/otk_xK3mQ9vRt2LwZa8pYc4dNQ');

function request(
  method: string,
  origin?: string,
  contentType = 'application/x-www-form-urlencoded',
): Request {
  const headers = new Headers();
  if (origin !== undefined) headers.set('origin', origin);
  if (contentType) headers.set('content-type', contentType);
  return new Request(URL, { method, headers });
}

describe('isForbiddenFormOrigin', () => {
  it('allows safe methods and same-origin forms', () => {
    expect(isForbiddenFormOrigin(request('GET'), URL)).toBe(false);
    expect(isForbiddenFormOrigin(request('POST', URL.origin), URL)).toBe(false);
  });

  it('allows an originless or cross-origin form only for a capability pay token', () => {
    expect(isForbiddenFormOrigin(request('POST'), URL)).toBe(false);
    expect(isForbiddenFormOrigin(request('POST', 'https://other.example'), URL)).toBe(false);

    const bareId = new globalThis.URL('https://shop.example/pay/ord_h5tm8qp3vn');
    expect(isForbiddenFormOrigin(request('POST'), bareId)).toBe(true);

    const legacy = new globalThis.URL(
      'https://shop.example/pay/123e4567-e89b-12d3-a456-426614174000',
    );
    expect(isForbiddenFormOrigin(request('POST'), legacy)).toBe(true);
  });

  it('lets provider callbacks through (they post form bodies with no matching Origin)', () => {
    for (const path of ['/api/webhook', '/api/webhook/alipay', '/api/webhook/opennode']) {
      const u = new globalThis.URL(`https://shop.example${path}`);
      expect(isForbiddenFormOrigin(request('POST'), u)).toBe(false);
      expect(isForbiddenFormOrigin(request('POST', 'https://evil.example'), u)).toBe(false);
    }
    // ...but nothing nearby: other API routes, deeper paths, and non-POST methods.
    for (const path of ['/api/checkout', '/api/webhooks', '/api/webhook/a/b', '/api/webhook/..%2Fcart']) {
      const u = new globalThis.URL(`https://shop.example${path}`);
      expect(isForbiddenFormOrigin(request('POST', 'https://evil.example'), u)).toBe(true);
    }
    const u = new globalThis.URL('https://shop.example/api/webhook/alipay');
    expect(isForbiddenFormOrigin(request('PUT', 'https://evil.example'), u)).toBe(true);
  });

  it('does not extend the exception to other methods or routes', () => {
    expect(isForbiddenFormOrigin(request('PUT'), URL)).toBe(true);
    const order = new globalThis.URL(
      'https://shop.example/order/otk_xK3mQ9vRt2LwZa8pYc4dNQ',
    );
    expect(isForbiddenFormOrigin(request('POST'), order)).toBe(true);
  });

  it('matches Astro for non-form bodies and missing content types', () => {
    expect(isForbiddenFormOrigin(request('POST', 'https://other.example', 'application/json'), URL))
      .toBe(false);
    expect(isForbiddenFormOrigin(request('POST', URL.origin, ''), URL)).toBe(false);
    expect(isForbiddenFormOrigin(request('POST', undefined, ''), URL)).toBe(true);
  });

  describe('review form (/api/reviews)', () => {
    const reviews = new globalThis.URL('https://shop.example/api/reviews');

    it('allows Origin: null and originless form POSTs (no-referrer order page)', () => {
      expect(isForbiddenFormOrigin(request('POST', 'null'), reviews)).toBe(false);
      expect(isForbiddenFormOrigin(request('POST'), reviews)).toBe(false);
      expect(isForbiddenFormOrigin(request('POST', 'null', 'multipart/form-data'), reviews)).toBe(
        false,
      );
    });

    it('still allows same-origin and refuses a real foreign origin', () => {
      expect(isForbiddenFormOrigin(request('POST', reviews.origin), reviews)).toBe(false);
      expect(isForbiddenFormOrigin(request('POST', 'https://evil.example'), reviews)).toBe(true);
    });

    it('keeps Origin: null forbidden on every other route', () => {
      for (const path of ['/api/cart', '/api/checkout', '/api/admin/reviews/x', '/api/reviews/x']) {
        const u = new globalThis.URL(`https://shop.example${path}`);
        expect(isForbiddenFormOrigin(request('POST', 'null'), u)).toBe(true);
        expect(isForbiddenFormOrigin(request('POST', 'https://evil.example'), u)).toBe(true);
      }
    });

    it('does not extend to other methods, and GET is unaffected', () => {
      expect(isForbiddenFormOrigin(request('PUT', 'null'), reviews)).toBe(true);
      expect(isForbiddenFormOrigin(request('DELETE', 'null'), reviews)).toBe(true);
      expect(isForbiddenFormOrigin(request('GET', 'null'), reviews)).toBe(false);
    });

    it('judges the stripped path: /zh/api/reviews is a 404 upstream, never exempt itself', () => {
      const raw = new globalThis.URL('https://shop.example/zh/api/reviews');
      expect(resolveLocaleRequest(raw.pathname).kind).toBe('not-found');
      // Were it ever judged raw, the exemption must not apply.
      expect(isForbiddenFormOrigin(request('POST', 'null'), raw)).toBe(true);
      // What the middleware actually passes for the real route:
      expect(
        isForbiddenFormOrigin(
          request('POST', 'null'),
          strippedUrl(reviews, resolveLocaleRequest(reviews.pathname).path),
        ),
      ).toBe(false);
    });
  });
});
