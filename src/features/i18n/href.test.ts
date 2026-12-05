import { describe, expect, it } from 'vitest';
import { localizeHref, pathInLocale } from './href';

const zh = (href: string, origin?: string) => localizeHref(href, 'zh', origin);

describe('localizeHref', () => {
  it('prefixes storefront paths', () => {
    expect(zh('/')).toBe('/zh');
    expect(zh('/products')).toBe('/zh/products');
    expect(zh('/products/tee')).toBe('/zh/products/tee');
    expect(zh('/categories/a')).toBe('/zh/categories/a');
    expect(zh('/cart')).toBe('/zh/cart');
    expect(zh('/express')).toBe('/zh/express');
    expect(zh('/search')).toBe('/zh/search');
  });

  it('keeps query and hash intact', () => {
    expect(zh('/search?q=a%20b&page=2')).toBe('/zh/search?q=a%20b&page=2');
    expect(zh('/products#reviews')).toBe('/zh/products#reviews');
    expect(zh('/?sort=price')).toBe('/zh?sort=price');
    expect(zh('/#top')).toBe('/zh#top');
  });

  it('never double-prefixes', () => {
    expect(zh('/zh')).toBe('/zh');
    expect(zh('/zh/products')).toBe('/zh/products');
    expect(zh(zh('/products'))).toBe('/zh/products');
  });

  it.each([
    'https://example.com/products',
    'http://example.com/',
    '//cdn.example.com/products',
    'mailto:a@b.co',
    'tel:+123',
    'javascript:void(0)',
    '#top',
    '?page=2',
    'products/tee',
    '',
    '/_astro/app.css',
    '/images/a.png',
    '/api/cart',
    '/api/checkout',
    '/admin',
    '/admin/login',
    '/cdn-cgi/x',
    '/licenses/OFL.txt',
    '/favicon.svg',
    '/sitemap.xml',
    '/robots.txt',
    '/llms.txt',
    '/unknown-route',
  ])('leaves %j alone', (href) => {
    expect(zh(href)).toBe(href);
  });

  it('is the identity for the default locale', () => {
    expect(localizeHref('/products', 'en')).toBe('/products');
  });

  it('handles absolute same-origin URLs only when given the origin', () => {
    const origin = 'https://shop.example';
    expect(zh('https://shop.example/cart', origin)).toBe('https://shop.example/zh/cart');
    expect(zh('https://shop.example/order/otk_1?x=1', origin)).toBe(
      'https://shop.example/zh/order/otk_1?x=1',
    );
    expect(zh('https://shop.example', origin)).toBe('https://shop.example/zh');
    expect(zh('https://other.example/cart', origin)).toBe('https://other.example/cart');
    expect(zh('https://shop.example/cart')).toBe('https://shop.example/cart');
    expect(zh('https://shop.example/api/cart', origin)).toBe('https://shop.example/api/cart');
  });
});

describe('pathInLocale', () => {
  it('builds each language variant', () => {
    expect(pathInLocale('/', 'en')).toBe('/');
    expect(pathInLocale('/', 'zh')).toBe('/zh');
    expect(pathInLocale('/products/x', 'zh')).toBe('/zh/products/x');
    expect(pathInLocale('/products/x', 'en')).toBe('/products/x');
  });
});
