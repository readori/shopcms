import { describe, expect, it } from 'vitest';
import { addedQty, clampQty, maxQtyFor, stepperState, updatedQty, CART_QTY_LIMIT } from './qty';

describe('maxQtyFor', () => {
  it('is the stock, capped by the line ceiling, at least 1', () => {
    expect(maxQtyFor(5)).toBe(5);
    expect(maxQtyFor(500)).toBe(CART_QTY_LIMIT);
    expect(maxQtyFor(0)).toBe(1);
    expect(maxQtyFor(-3)).toBe(1);
    expect(maxQtyFor(Number.NaN)).toBe(1);
  });
});

describe('clampQty', () => {
  it('defaults to 1 for anything that is not a whole number', () => {
    for (const bad of [undefined, null, '', 'abc', '2.5', '1e3', ' ']) expect(clampQty(bad)).toBe(1);
  });
  it('clamps into [1, max]', () => {
    expect(clampQty('3', 10)).toBe(3);
    expect(clampQty('0', 10)).toBe(1);
    expect(clampQty('-4', 10)).toBe(1);
    expect(clampQty('50', 10)).toBe(10);
    expect(clampQty('1000')).toBe(CART_QTY_LIMIT);
    expect(clampQty('999999999999')).toBe(1); // too long to be a sane number
  });
  it('never lets a huge stock raise the ceiling', () => {
    expect(clampQty('500', 1000)).toBe(CART_QTY_LIMIT);
  });
});

describe('stepperState', () => {
  it('disables minus at 1 and plus at the stock max', () => {
    expect(stepperState(1, 5)).toMatchObject({
      minusDisabled: true,
      plusDisabled: false,
      minusQty: 1,
      plusQty: 2,
      showMaxHint: false,
    });
    expect(stepperState(5, 5)).toMatchObject({
      minusDisabled: false,
      plusDisabled: true,
      minusQty: 4,
      plusQty: 5,
      max: 5,
      showMaxHint: true,
    });
  });
  it('handles a line already above the available stock', () => {
    const s = stepperState(8, 3);
    expect(s.plusDisabled).toBe(true);
    expect(s.plusQty).toBe(3);
    expect(s.minusQty).toBe(7);
  });
  it('a single-stock line has both buttons disabled', () => {
    const s = stepperState(1, 1);
    expect(s.minusDisabled && s.plusDisabled).toBe(true);
  });
});

describe('addedQty', () => {
  it('adds to the existing line and clamps to the stock', () => {
    expect(addedQty(0, '2', 10)).toBe(2);
    expect(addedQty(3, '2', 10)).toBe(5);
    expect(addedQty(9, '5', 10)).toBe(10);
    expect(addedQty(0, '99', 4)).toBe(4);
  });
  it('without a qty it adds one, as before', () => {
    expect(addedQty(1, undefined, 10)).toBe(2);
  });
  it('does not grow a line that is already at the cap', () => {
    expect(addedQty(CART_QTY_LIMIT, '1', 1000)).toBe(CART_QTY_LIMIT);
  });
});

describe('updatedQty (cart update / step)', () => {
  it('holds the target to stock and the per-line ceiling', () => {
    expect(updatedQty('3', 10)).toBe(3);
    expect(updatedQty('50', 4)).toBe(4);
    expect(updatedQty('500', 1000)).toBe(CART_QTY_LIMIT);
    expect(updatedQty(7, 7)).toBe(7);
  });
  it('a sold-out line is capped at 1 (the cart flags it), as the stepper does', () => {
    expect(updatedQty('5', 0)).toBe(1);
    expect(updatedQty('5', 0)).toBe(maxQtyFor(0));
  });
  it('anything that is not a positive whole number means remove', () => {
    for (const bad of ['0', '-1', '2.5', 'abc', '', null, undefined, 'NaN']) {
      expect(updatedQty(bad, 10)).toBeNull();
    }
  });
});
