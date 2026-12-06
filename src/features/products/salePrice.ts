import { formatMoney, toMinorUnits } from '../../money';

/**
 * Sale-price ("compare at") rules, in one pure place so the admin form, the
 * variant editor and the storefront models cannot disagree (ADR-002 §1).
 *
 * A compare-at price is the struck-through "was" price in integer minor units.
 * It counts ONLY when strictly greater than the current price; anything else —
 * null, equal, lower, non-integer — is treated as "no sale" on every read, so a
 * price edit that later overtakes it never renders a fake discount.
 */

/** True when `compareAt` is a real, higher "was" price than `price`. */
export function isOnSale(
  price: number,
  compareAt: number | null | undefined,
): compareAt is number {
  return (
    typeof compareAt === 'number' &&
    Number.isInteger(compareAt) &&
    Number.isInteger(price) &&
    compareAt > price
  );
}

export interface SaleDisplay {
  /** Formatted "was" price. */
  compareAtPrice: string;
  /** Formatted difference (compareAt - price). */
  savings: string;
}

/** Formatted sale display, or null when there is no genuine sale. */
export function saleDisplay(
  price: number,
  compareAt: number | null | undefined,
  currency: string,
): SaleDisplay | null {
  if (!isOnSale(price, compareAt)) return null;
  return {
    compareAtPrice: formatMoney(compareAt, currency),
    savings: formatMoney(compareAt - price, currency),
  };
}

/**
 * Parse an admin "compare at" field (major units, blank = none).
 * `price` is the minor-unit price it must exceed. Returns the minor-unit value,
 * `null` for blank, or an error key the caller turns into a message.
 */
export function parseCompareAt(
  raw: string | null | undefined,
  price: number,
  currency: string,
): { value: number | null } | { error: 'invalid' | 'not_higher' } {
  const text = String(raw ?? '').trim();
  if (text === '') return { value: null };
  const major = Number(text);
  if (!Number.isFinite(major) || major <= 0) return { error: 'invalid' };
  const minor = toMinorUnits(major, currency);
  if (!Number.isSafeInteger(minor)) return { error: 'invalid' };
  if (minor <= price) return { error: 'not_higher' };
  return { value: minor };
}

export const COMPARE_AT_ERRORS = {
  invalid: 'Compare-at price must be a positive number (leave blank for no sale).',
  not_higher: 'Compare-at price must be higher than the current price (or leave it blank).',
} as const;
