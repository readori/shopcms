import { describe, expect, it } from 'vitest';
import { buildReviewModels, formatReviewDate, parseSqliteUtc, type ReviewRow } from './model';

const row = (over: Partial<ReviewRow> = {}): ReviewRow => ({
  id: 1,
  public_id: 'rev_abcdefghjk',
  product_id: 7,
  order_id: 9,
  rating: 5,
  author_name: 'Mei',
  body: '<b>great</b>',
  locale: 'en',
  status: 'approved',
  created_at: '2026-03-04 23:30:00',
  moderated_at: null,
  ...over,
});

describe('parseSqliteUtc', () => {
  it('reads sqlite datetimes as UTC', () => {
    expect(parseSqliteUtc('2026-03-04 23:30:00')?.toISOString()).toBe('2026-03-04T23:30:00.000Z');
    expect(parseSqliteUtc('garbage')).toBeNull();
  });
});

describe('formatReviewDate', () => {
  it('formats per locale in UTC', () => {
    expect(formatReviewDate('2026-03-04 23:30:00', 'en')).toBe('Mar 4, 2026');
    expect(formatReviewDate('2026-03-04 23:30:00', 'zh')).toContain('2026');
  });
});

describe('buildReviewModels', () => {
  it('exposes public id, author, rating, date and the raw plain-text body, nothing internal', () => {
    const [m] = buildReviewModels([row()], 'en');
    expect(m).toEqual({
      id: 'rev_abcdefghjk',
      author: 'Mei',
      rating: 5,
      date: 'Mar 4, 2026',
      dateTime: '2026-03-04',
      body: '<b>great</b>',
    });
    expect(Object.keys(m!)).not.toContain('order_id');
  });
  it('keeps a null body null', () => {
    expect(buildReviewModels([row({ body: null })], 'en')[0]!.body).toBeNull();
  });
});
