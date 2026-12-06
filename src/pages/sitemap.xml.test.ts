import { describe, it, expect } from 'vitest';
import { sitemapEntries } from './sitemap.xml';

const data = {
  categories: [{ slug: 'hats' }],
  products: [{ slug: 'beanie' }],
  pages: [
    { slug: 'about', updated_at: '2026-01-02 03:04:05' },
    { slug: 'faq', updated_at: null },
  ],
};
const paths = (home: string | null) => sitemapEntries(home, data).map((e) => e.path);

describe('sitemapEntries', () => {
  it('lists the catalog at / when the home page is the catalog', () => {
    expect(paths(null)[0]).toBe('/');
    expect(paths(null)).not.toContain('/products');
  });

  // With `/` taken over, it renders the chosen target and canonicals to it — so
  // listing `/` would be a non-canonical duplicate of a URL already in the
  // sitemap, and the real catalog would be absent altogether.
  it('lists the catalog at /products once the home page is overridden', () => {
    expect(paths('page:3')[0]).toBe('/products');
    expect(paths('page:3')).not.toContain('/');
  });

  it('covers every category, product, and published page', () => {
    const p = paths(null);
    expect(p).toContain('/categories/hats');
    expect(p).toContain('/products/beanie');
    expect(p).toContain('/pages/about');
    expect(p).toHaveLength(5);
  });

  it('never lists private or transactional pages', () => {
    for (const p of paths(null)) {
      expect(p).not.toMatch(/^\/(search|cart|checkout|account|order|pay|express|admin|api)/);
    }
  });

  it('never emits a duplicate URL', () => {
    for (const home of [null, 'page:3', 'product:9']) {
      const p = paths(home);
      expect(new Set(p).size).toBe(p.length);
    }
  });

  it('sets lastmod only where updated_at exists', () => {
    const entries = sitemapEntries(null, data);
    expect(entries.find((e) => e.path === '/pages/about')?.lastmod).toBe('2026-01-02T03:04:05Z');
    expect(entries.find((e) => e.path === '/pages/faq')).not.toHaveProperty('lastmod');
    expect(entries.find((e) => e.path === '/products/beanie')).not.toHaveProperty('lastmod');
  });
});
