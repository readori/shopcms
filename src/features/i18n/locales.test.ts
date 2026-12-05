import { describe, expect, it } from 'vitest';
import {
  HREFLANG,
  HTML_LANG,
  LOCALES,
  OG_LOCALE,
  getLocale,
  isLocalizablePath,
  stripLocalePrefix,
} from './locales';

describe('locale tables', () => {
  it('maps each locale to its tags', () => {
    expect(LOCALES).toEqual(['en', 'zh']);
    expect(HTML_LANG).toEqual({ en: 'en', zh: 'zh-Hans' });
    expect(HREFLANG).toEqual({ en: 'en', zh: 'zh-Hans' });
    expect(OG_LOCALE).toEqual({ en: 'en_US', zh: 'zh_CN' });
  });

  it('getLocale falls back to the default', () => {
    expect(getLocale({ locale: 'zh' })).toBe('zh');
    expect(getLocale({ locale: 'fr' })).toBe('en');
    expect(getLocale(undefined)).toBe('en');
  });
});

describe('stripLocalePrefix', () => {
  it.each([
    ['/zh', { locale: 'zh', path: '/', prefixed: true }],
    ['/zh/', { locale: 'zh', path: '/', prefixed: true }],
    ['/zh/products/tee', { locale: 'zh', path: '/products/tee', prefixed: true }],
    ['/', { locale: 'en', path: '/', prefixed: false }],
    ['/products', { locale: 'en', path: '/products', prefixed: false }],
    ['/zhx', { locale: 'en', path: '/zhx', prefixed: false }],
    ['/zhx/products', { locale: 'en', path: '/zhx/products', prefixed: false }],
    ['/ZH/products', { locale: 'en', path: '/ZH/products', prefixed: false }],
    ['/en/products', { locale: 'en', path: '/en/products', prefixed: false }],
  ])('%s', (input, expected) => {
    expect(stripLocalePrefix(input)).toEqual(expected);
  });

  it('strips only one prefix', () => {
    expect(stripLocalePrefix('/zh/zh/products')).toEqual({
      locale: 'zh',
      path: '/zh/products',
      prefixed: true,
    });
  });
});

describe('isLocalizablePath', () => {
  it.each([
    '/',
    '/products',
    '/products/sample-tee',
    '/categories',
    '/categories/apparel',
    '/pages/about',
    '/search',
    '/cart',
    '/checkout',
    '/checkout/anything',
    '/account',
    '/account/login',
    '/order/otk_abc',
    '/pay/otk_abc',
    '/partials/cart',
    '/express',
    '/payment-setup',
    '/404',
    '/products/',
    '/cart/',
  ])('allows %s', (path) => {
    expect(isLocalizablePath(path)).toBe(true);
  });

  it.each([
    '/admin',
    '/admin/login',
    '/api/products',
    '/api/admin/x',
    '/images/a.png',
    '/_astro/x.js',
    '/sitemap.xml',
    '/robots.txt',
    '/llms.txt',
    '/cdn-cgi/trace',
    '/licenses/x.txt',
    '/productsx',
    '/order/',
    '/zh/products',
    '',
    'products',
    '//admin',
    '/products//x',
    '/products/../admin',
    '/products/./x',
    '/products/%2e%2e/admin',
    '/products/a%2Fb',
    '/products/a%5cb',
    '/products/%252e%252e/admin',
    '/%2561dmin',
    '/products\\x',
    '/%61dmin',
  ])('rejects %s', (path) => {
    expect(isLocalizablePath(path)).toBe(false);
  });
});
