import { describe, expect, it } from 'vitest';
import { REVIEW_OUTCOMES, isReviewSuccess, parseReviewOutcome } from './outcome';
import { en } from '../i18n/messages/en';
import { zh } from '../i18n/messages/zh';

describe('parseReviewOutcome', () => {
  it('accepts only whitelisted codes', () => {
    for (const code of REVIEW_OUTCOMES) expect(parseReviewOutcome(code)).toBe(code);
    for (const bad of ['<script>', '', 'THANKS', 'constructor', null, undefined, 7])
      expect(parseReviewOutcome(bad)).toBeNull();
  });
  it('only "thanks" is a success', () => {
    expect(REVIEW_OUTCOMES.filter(isReviewSuccess)).toEqual(['thanks']);
  });
  it('every code has an English and a Chinese message', () => {
    for (const code of REVIEW_OUTCOMES) {
      const key = `review.outcome.${code}`;
      expect(key in en, key).toBe(true);
      expect(key in zh, key).toBe(true);
    }
  });
});
