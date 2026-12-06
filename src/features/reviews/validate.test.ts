import { describe, expect, it } from 'vitest';
import {
  cleanReviewText,
  parseRating,
  parseReviewInput,
  REVIEW_BODY_MAX,
  REVIEW_NAME_MAX,
} from './validate';

describe('parseRating', () => {
  it('accepts only the integers 1 to 5', () => {
    for (const ok of ['1', '2', '3', '4', '5', ' 5 ']) expect(parseRating(ok)).toBe(Number(ok.trim()));
    for (const bad of ['0', '6', '4.5', '4abc', '', '-1', '١', null, undefined, '1e0'])
      expect(parseRating(bad)).toBeNull();
  });
});

describe('cleanReviewText', () => {
  it('normalises newlines and strips control and bidi characters', () => {
    expect(cleanReviewText('a\r\nb\rc')).toBe('a\nb\nc');
    expect(cleanReviewText('a\u0000b\u0007c')).toBe('abc');
    expect(cleanReviewText('x‮y')).toBe('xy');
    expect(cleanReviewText('  hi  ')).toBe('hi');
  });
  it('leaves markup as plain text (escaping happens at render time)', () => {
    expect(cleanReviewText('<script>alert(1)</script>')).toBe('<script>alert(1)</script>');
  });
});

describe('parseReviewInput', () => {
  const base = { rating: '5', name: 'Mei', body: 'Lovely mug' };

  it('returns clean data', () => {
    expect(parseReviewInput(base)).toEqual({
      data: { rating: 5, authorName: 'Mei', body: 'Lovely mug' },
    });
  });
  it('treats a blank body as null', () => {
    expect(parseReviewInput({ ...base, body: '   ' })).toEqual({
      data: { rating: 5, authorName: 'Mei', body: null },
    });
  });
  it('collapses whitespace in the nickname to one line', () => {
    const r = parseReviewInput({ ...base, name: ' A \n  B ' });
    expect('data' in r && r.data.authorName).toBe('A B');
  });
  it('rejects a bad rating, missing name, and over-long fields', () => {
    expect(parseReviewInput({ ...base, rating: '9' })).toEqual({ error: 'rating' });
    expect(parseReviewInput({ ...base, name: '  ' })).toEqual({ error: 'name' });
    expect(parseReviewInput({ ...base, name: 'x'.repeat(REVIEW_NAME_MAX + 1) })).toEqual({
      error: 'nameTooLong',
    });
    expect(parseReviewInput({ ...base, body: 'x'.repeat(REVIEW_BODY_MAX + 1) })).toEqual({
      error: 'bodyTooLong',
    });
  });
  it('counts code points, so an emoji is one character', () => {
    const r = parseReviewInput({ ...base, name: '😀'.repeat(REVIEW_NAME_MAX) });
    expect('data' in r).toBe(true);
    expect(parseReviewInput({ ...base, body: '😀'.repeat(REVIEW_BODY_MAX) })).toHaveProperty('data');
  });
});
