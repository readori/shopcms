/**
 * Rating presentation helpers (ADR-002 §2). Pure.
 */

export interface Rating {
  /** Average, rounded to one decimal, within 1–5. */
  value: number;
  /** Approved reviews counted; always >= 1 when a Rating exists. */
  count: number;
}

/**
 * Build a Rating from an aggregate row. Returns undefined when there are no
 * approved reviews — a product with no reviews has NO rating, not a zero one.
 */
export function buildRating(
  avg: number | null | undefined,
  count: number | null | undefined,
): Rating | undefined {
  const n = Number(count ?? 0);
  const a = Number(avg ?? 0);
  if (!Number.isFinite(n) || !Number.isFinite(a) || n < 1) return undefined;
  const value = Math.min(5, Math.max(1, Math.round(a * 10) / 10));
  return { value, count: Math.floor(n) };
}

export type StarState = 'full' | 'half' | 'empty';

/** Five star states for a value, rounding to the nearest half star. */
export function starStates(value: number): StarState[] {
  const halves = Math.round(Math.min(5, Math.max(0, value)) * 2);
  return Array.from({ length: 5 }, (_, i) => {
    const filled = halves - i * 2;
    return filled >= 2 ? 'full' : filled === 1 ? 'half' : 'empty';
  });
}
