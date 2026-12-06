/**
 * CJK search helpers. FTS5's unicode61 tokenizer does not segment Chinese, so
 * queries containing CJK characters use a bounded, parameterized LIKE instead
 * (features/products/search.ts). Pure so the rules are unit-testable.
 */

/** Han (incl. extension A and compatibility), kana, Hangul and CJK punctuation-free ranges. */
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿\u{20000}-\u{2fa1f}]/u;

export function hasCjk(text: string): boolean {
  return CJK.test(text);
}

/** D1 rejects LIKE patterns over 50 bytes ("pattern too complex"). */
export const MAX_LIKE_PATTERN_BYTES = 50;
/** Per-query term cap, so a pasted paragraph cannot build a huge WHERE. */
export const MAX_CJK_TERMS = 4;
/** Hard ceiling on matches a CJK search will count or page through. */
export const MAX_CJK_MATCHES = 200;

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/** Escape LIKE wildcards and the escape character itself (use with ESCAPE '\'). */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * `%term%` with wildcards in the term escaped, trimmed (by whole characters,
 * never splitting an escape pair or a surrogate pair) to fit D1's pattern limit.
 */
export function likePattern(term: string): string {
  let escaped = '';
  for (const ch of Array.from(term)) {
    const piece = escapeLike(ch);
    if (utf8Length(`%${escaped}${piece}%`) > MAX_LIKE_PATTERN_BYTES) break;
    escaped += piece;
  }
  return `%${escaped}%`;
}

/** Whitespace-separated, de-duplicated terms (AND-ed), capped; empty if none. */
export function cjkSearchTerms(query: string): string[] {
  const seen = new Set<string>();
  for (const term of query.trim().split(/\s+/)) {
    if (term) seen.add(term);
    if (seen.size >= MAX_CJK_TERMS) break;
  }
  return [...seen];
}
