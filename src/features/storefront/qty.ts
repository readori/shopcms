/**
 * Quantity rules shared by the add-to-cart action, the product purchase form and
 * the cart steppers (ADR-002 §4). Pure.
 */

/** Per-line ceiling, mirrored by the cart cookie's own clamp. */
export const CART_QTY_LIMIT = 99;

/**
 * The most a shopper can put on ONE line: the available stock, never above the
 * per-line ceiling, and never below 1 (a sold-out line still shows a "1" the
 * cart then flags as out of stock rather than a stepper that cannot move).
 */
export function maxQtyFor(stock: number): number {
  const available = Number.isFinite(stock) ? Math.floor(stock) : 0;
  return Math.max(1, Math.min(available, CART_QTY_LIMIT));
}

/**
 * Parse a posted `qty` and clamp it to [1, max]. Anything that is not a whole
 * number (blank, "abc", "2.5", NaN) is 1, so the old "add one" behaviour is
 * exactly what a form without a qty field still does.
 */
export function clampQty(raw: unknown, max: number = CART_QTY_LIMIT): number {
  const text = String(raw ?? '').trim();
  if (!/^-?\d{1,9}$/.test(text)) return 1;
  const ceiling = Math.max(1, Math.min(Math.floor(max), CART_QTY_LIMIT));
  return Math.min(Math.max(Number(text), 1), ceiling);
}

export interface StepperState {
  qty: number;
  max: number;
  minusQty: number;
  plusQty: number;
  /** "−" is disabled at 1: removing a line is its own button. */
  minusDisabled: boolean;
  /** "+" is disabled at the max, where the "max N" hint shows. */
  plusDisabled: boolean;
  showMaxHint: boolean;
}

/** What a cart line's −/+ buttons submit and whether each is enabled. */
export function stepperState(qty: number, stock: number): StepperState {
  const max = maxQtyFor(stock);
  const current = Math.max(1, Math.floor(qty));
  return {
    qty: current,
    max,
    minusQty: Math.max(1, current - 1),
    plusQty: Math.min(max, current + 1),
    minusDisabled: current <= 1,
    plusDisabled: current >= max,
    showMaxHint: current >= max,
  };
}

/**
 * New quantity for an `add` action: what is already on the line plus what was
 * asked for, held to the stock/ceiling cap (an already-over-cap line is left
 * at the cap, not grown).
 */
export function addedQty(existing: number, requested: unknown, stock: number): number {
  const max = maxQtyFor(stock);
  return Math.min(max, Math.max(0, existing) + clampQty(requested, max));
}

/**
 * Target quantity for a cart `update`/`step`: a positive whole number held to
 * min(stock, per-line ceiling) — the same cap the "max N" hint shows. Anything
 * else (0, negative, fractional, NaN) is null, meaning "remove the line".
 */
export function updatedQty(raw: unknown, stock: number): number | null {
  const n = Number(raw);
  if (raw === null || raw === undefined || raw === '' || !Number.isInteger(n) || n < 1) return null;
  return Math.min(n, maxQtyFor(stock));
}
