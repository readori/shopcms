import { DEFAULT_LOCALE, isLocale, localePrefix, type Locale } from '../i18n/locales';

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

/**
 * Locale for a review submission. The order page sends no Referer
 * (`Referrer-Policy: no-referrer`), so the form carries its own hidden `locale`.
 * Absent → the middleware's locale; present but unknown → the default ('en').
 */
export function parseReviewLocale(raw: unknown, fallback: Locale = DEFAULT_LOCALE): Locale {
  if (raw === null || raw === undefined) return fallback;
  return isLocale(raw) ? raw : DEFAULT_LOCALE;
}

/** Where /api/reviews sends the buyer back to: the order page in THEIR language. */
export function reviewBackPath(locale: Locale, token: string, outcome: ReviewOutcome): string {
  return `${localePrefix(locale)}/order/${token}?review=${outcome}#reviews`;
}
