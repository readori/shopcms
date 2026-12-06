import { describe, expect, it } from 'vitest';
import {
  REVIEW_OUTCOMES,
  isReviewSuccess,
  parseReviewLocale,
  parseReviewOutcome,
  reviewBackPath,
} from './outcome';
import { localizeLocation } from '../i18n/request';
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

describe('parseReviewLocale', () => {
  it('accepts known locales', () => {
    expect(parseReviewLocale('zh')).toBe('zh');
    expect(parseReviewLocale('en', 'zh')).toBe('en');
  });
  it('unknown values are en, even when a fallback exists', () => {
    for (const bad of ['', 'fr', 'ZH', '/zh', 'constructor', 7]) {
      expect(parseReviewLocale(bad, 'zh')).toBe('en');
    }
  });
  it('absent uses the fallback, else en', () => {
    expect(parseReviewLocale(null, 'zh')).toBe('zh');
    expect(parseReviewLocale(undefined)).toBe('en');
  });
});

describe('reviewBackPath', () => {
  const token = 'otk_xK3mQ9vRt2LwZa8pYc4dNQ';
  it('prefixes only non-default locales', () => {
    expect(reviewBackPath('en', token, 'thanks')).toBe(`/order/${token}?review=thanks#reviews`);
    expect(reviewBackPath('zh', token, 'thanks')).toBe(`/zh/order/${token}?review=thanks#reviews`);
  });
  it('is not double-prefixed by the middleware Location localizer', () => {
    const zh = reviewBackPath('zh', token, 'duplicate');
    expect(localizeLocation(zh, 'zh', 'https://shop.example')).toBe(zh);
    // en path localized by a Referer-derived zh locale gets prefixed once, never twice
    expect(localizeLocation(reviewBackPath('en', token, 'thanks'), 'zh', 'https://shop.example')).toBe(
      `/zh/order/${token}?review=thanks#reviews`,
    );
  });
});
