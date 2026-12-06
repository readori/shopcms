/**
 * The one-shot result codes /api/reviews hands back to the order page in
 * `?review=<code>`. A closed whitelist: the page maps a code to a translated
 * message and ignores anything else, so a crafted URL can never inject text.
 */
export const REVIEW_OUTCOMES = [
  'thanks',
  'duplicate',
  'rating',
  'name',
  'nameTooLong',
  'bodyTooLong',
  'verify',
  'invalid',
] as const;

export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export function parseReviewOutcome(raw: unknown): ReviewOutcome | null {
  return typeof raw === 'string' && (REVIEW_OUTCOMES as readonly string[]).includes(raw)
    ? (raw as ReviewOutcome)
    : null;
}

/** Everything except a success is shown as a problem. */
export const isReviewSuccess = (outcome: ReviewOutcome): boolean => outcome === 'thanks';
