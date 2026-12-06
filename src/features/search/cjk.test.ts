import { describe, it, expect } from 'vitest';
import {
  hasCjk,
  escapeLike,
  likePattern,
  cjkSearchTerms,
  MAX_CJK_TERMS,
  MAX_LIKE_PATTERN_BYTES,
} from './cjk';

describe('hasCjk', () => {
  it('detects Han, kana and Hangul', () => {
    expect(hasCjk('圆领T恤')).toBe(true);
    expect(hasCjk('tee 恤')).toBe(true);
    expect(hasCjk('ひらがな')).toBe(true);
    expect(hasCjk('한글')).toBe(true);
    expect(hasCjk('𠀀')).toBe(true); // supplementary plane
  });
  it('is false for Latin, digits and punctuation', () => {
    expect(hasCjk('sample tee 2024!')).toBe(false);
    expect(hasCjk('café')).toBe(false);
    expect(hasCjk('')).toBe(false);
  });
});

describe('escapeLike / likePattern', () => {
  it('escapes %, _ and the escape character', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
  it('wraps the escaped term in wildcards', () => {
    expect(likePattern('T恤')).toBe('%T恤%');
    expect(likePattern('a%b')).toBe('%a\\%b%');
  });
  it('never exceeds the D1 pattern size, counting bytes', () => {
    const pattern = likePattern('恤'.repeat(40));
    expect(new TextEncoder().encode(pattern).length).toBeLessThanOrEqual(MAX_LIKE_PATTERN_BYTES);
    expect(pattern.startsWith('%恤')).toBe(true);
    const escapes = likePattern('%'.repeat(60));
    expect(new TextEncoder().encode(escapes).length).toBeLessThanOrEqual(MAX_LIKE_PATTERN_BYTES);
    // trimming must not leave a dangling escape character
    expect(escapes.replace(/\\%/g, '').replace(/%/g, '')).toBe('');
  });
  it('does not split surrogate pairs', () => {
    const pattern = likePattern('𠀀'.repeat(30));
    expect(pattern).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});

describe('cjkSearchTerms', () => {
  it('splits on whitespace and dedupes', () => {
    expect(cjkSearchTerms('  圆领  T恤 圆领 ')).toEqual(['圆领', 'T恤']);
  });
  it('caps the term count', () => {
    expect(cjkSearchTerms('一 二 三 四 五 六')).toHaveLength(MAX_CJK_TERMS);
  });
  it('is empty for blank input', () => {
    expect(cjkSearchTerms('   ')).toEqual([]);
  });
});
