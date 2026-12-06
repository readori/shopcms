import type { Locale } from '../i18n/locales';
import type { StorefrontReview } from '../storefront/models';

/** A persisted reviews row (see migration 0041). */
export interface ReviewRow {
  id: number;
  public_id: string;
  product_id: number;
  order_id: number;
  rating: number;
  author_name: string;
  body: string | null;
  locale: string;
  status: 'pending' | 'approved' | 'hidden';
  created_at: string; // 'YYYY-MM-DD HH:MM:SS' (UTC, sqlite datetime('now'))
  moderated_at: string | null;
}

/** SQLite stores UTC without a zone marker; parse it as UTC. */
export function parseSqliteUtc(value: string): Date | null {
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

export function formatReviewDate(value: string, locale: Locale): string {
  const date = parseSqliteUtc(value);
  if (!date) return '';
  const tag = locale === 'zh' ? 'zh-CN' : 'en-US';
  let formatter = FORMATTERS.get(tag);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeZone: 'UTC' });
    FORMATTERS.set(tag, formatter);
  }
  return formatter.format(date);
}

/**
 * Public review models. `body` is PLAIN TEXT: templates print it as an escaped
 * text node (never `set:html`); line breaks are the template's CSS concern
 * (`white-space: pre-line`). Only approved rows are ever passed in.
 */
export function buildReviewModels(rows: ReviewRow[], locale: Locale): StorefrontReview[] {
  return rows.map((row) => ({
    id: row.public_id,
    author: row.author_name,
    rating: row.rating,
    date: formatReviewDate(row.created_at, locale),
    dateTime: parseSqliteUtc(row.created_at)?.toISOString().slice(0, 10) ?? '',
    body: row.body,
  }));
}
