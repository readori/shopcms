/**
 * The order page re-checks itself every few seconds while an order is unconfirmed.
 * The attempt count rides in the URL (`?c=`), so no server state is needed. About two
 * minutes at 3 s a tick, then it stops and tells the buyer we will email them.
 */
export const CONFIRM_POLL_MAX = 40;

/** Parse the `c` query value: a small non-negative integer, anything else is 0. */
export function parsePollCount(raw: string | null): number {
  if (!raw || !/^\d{1,4}$/.test(raw)) return 0;
  return Math.min(Number(raw), CONFIRM_POLL_MAX);
}
