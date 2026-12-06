import { HREFLANG, LOCALES, type Locale } from '../i18n/locales';
import { pathInLocale } from '../i18n/href';

/**
 * Pure sitemap rendering (ADR-002 §6). Entries carry the UNPREFIXED path; each
 * becomes one `<url>` per locale, every one listing the full alternate set
 * (en, zh-Hans, x-default), as Google requires for hreflang in sitemaps.
 */

export interface SitemapEntry {
  /** Unprefixed storefront path. Only indexable, allowlisted pages belong here. */
  path: string;
  /** ISO date/time, or absent. Never fabricated. */
  lastmod?: string;
}

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * D1's `datetime('now')` values (`YYYY-MM-DD HH:MM:SS`, UTC) as W3C datetime.
 * Anything unparseable or empty becomes undefined so `lastmod` is omitted.
 */
export function toLastmod(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Number.isNaN(Date.parse(value)) ? undefined : value;
  }
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function renderSitemap(origin: string, entries: SitemapEntry[]): string {
  const abs = (path: string, locale: Locale) =>
    xmlEscape(new URL(pathInLocale(path, locale), origin).href);
  const urls = entries.flatMap((entry) => {
    const alternates = [
      ...LOCALES.map(
        (l) => `    <xhtml:link rel="alternate" hreflang="${HREFLANG[l]}" href="${abs(entry.path, l)}" />`,
      ),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${abs(entry.path, 'en')}" />`,
    ].join('\n');
    return LOCALES.map(
      (l) =>
        `  <url>\n    <loc>${abs(entry.path, l)}</loc>\n${
          entry.lastmod ? `    <lastmod>${xmlEscape(entry.lastmod)}</lastmod>\n` : ''
        }${alternates}\n  </url>`,
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}
