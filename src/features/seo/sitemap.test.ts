import { describe, it, expect } from 'vitest';
import { renderSitemap, toLastmod } from './sitemap';

const origin = 'https://shop.example';

describe('toLastmod', () => {
  it('converts D1 timestamps to UTC W3C datetime', () => {
    expect(toLastmod('2026-01-02 03:04:05')).toBe('2026-01-02T03:04:05Z');
  });
  it('keeps dates and ISO values', () => {
    expect(toLastmod('2026-01-02')).toBe('2026-01-02');
    expect(toLastmod('2026-01-02T03:04:05.123Z')).toBe('2026-01-02T03:04:05Z');
  });
  it('omits null, empty and garbage', () => {
    expect(toLastmod(null)).toBeUndefined();
    expect(toLastmod('')).toBeUndefined();
    expect(toLastmod('not a date')).toBeUndefined();
  });
});

describe('renderSitemap', () => {
  const xml = renderSitemap(origin, [
    { path: '/' },
    { path: '/pages/about', lastmod: '2026-01-02T03:04:05Z' },
  ]);

  it('declares the xhtml namespace', () => {
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
  });

  it('lists each page in both languages as its own url', () => {
    expect(xml.match(/<url>/g)).toHaveLength(4);
    expect(xml).toContain('<loc>https://shop.example/</loc>');
    expect(xml).toContain('<loc>https://shop.example/zh</loc>');
    expect(xml).toContain('<loc>https://shop.example/pages/about</loc>');
    expect(xml).toContain('<loc>https://shop.example/zh/pages/about</loc>');
  });

  it('puts en, zh-Hans and x-default alternates on every url', () => {
    const blocks = xml.split('<url>').slice(1);
    for (const block of blocks) {
      expect(block).toContain('hreflang="en"');
      expect(block).toContain('hreflang="zh-Hans"');
      expect(block).toContain('hreflang="x-default" href="https://shop.example/');
    }
    expect(xml).toContain('hreflang="x-default" href="https://shop.example/pages/about"');
  });

  it('emits lastmod only when given', () => {
    expect(xml.match(/<lastmod>/g)).toHaveLength(2);
    expect(xml).toContain('<lastmod>2026-01-02T03:04:05Z</lastmod>');
  });

  it('escapes XML metacharacters in URLs', () => {
    expect(renderSitemap(origin, [{ path: '/pages/a&b' }])).toContain('/pages/a&amp;b');
  });
});
