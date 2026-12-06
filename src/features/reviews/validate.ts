/**
 * Review submission parsing (ADR-002 §2). Pure: takes the posted fields, returns
 * clean values or an error key. The body is PLAIN TEXT — it is stored as typed
 * (normalised) and always rendered escaped, never through Markdown or HTML.
 */

export const REVIEW_NAME_MAX = 60;
export const REVIEW_BODY_MAX = 2000;

export type ReviewError = 'rating' | 'name' | 'nameTooLong' | 'bodyTooLong';

export interface ReviewInput {
  rating: number;
  authorName: string;
  /** null when left blank. */
  body: string | null;
}

/** Code points, matching SQLite's length() on TEXT. */
function length(text: string): number {
  return [...text].length;
}

/**
 * Normalise free text: NFC, CRLF → LF, drop control characters (keeping \n and
 * \t), and strip bidi/zero-width controls that could visually spoof a name.
 */
export function cleanReviewText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .replace(/[​-‏‪-‮⁠-⁤﻿]/g, '')
    .trim();
}

/** Parse the rating: an integer 1–5, nothing else (no "4.5", no "4abc"). */
export function parseRating(raw: unknown): number | null {
  const text = String(raw ?? '').trim();
  if (!/^[1-5]$/.test(text)) return null;
  return Number(text);
}

export function parseReviewInput(fields: {
  rating: unknown;
  name: unknown;
  body: unknown;
}): { data: ReviewInput } | { error: ReviewError } {
  const rating = parseRating(fields.rating);
  if (rating === null) return { error: 'rating' };

  // The nickname is a single line.
  const authorName = cleanReviewText(fields.name).replace(/\s+/g, ' ');
  if (authorName === '') return { error: 'name' };
  if (length(authorName) > REVIEW_NAME_MAX) return { error: 'nameTooLong' };

  const body = cleanReviewText(fields.body);
  if (length(body) > REVIEW_BODY_MAX) return { error: 'bodyTooLong' };

  return { data: { rating, authorName, body: body === '' ? null : body } };
}
