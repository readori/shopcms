import { describe, expect, it } from 'vitest';
import { isOnSale, parseCompareAt, saleDisplay } from './salePrice';

describe('isOnSale', () => {
  it('requires compare-at strictly above the price', () => {
    expect(isOnSale(1000, 1500)).toBe(true);
    expect(isOnSale(1000, 1001)).toBe(true);
    expect(isOnSale(1000, 1000)).toBe(false);
    expect(isOnSale(1000, 900)).toBe(false);
  });
  it('treats null, undefined and non-integers as no sale', () => {
    expect(isOnSale(1000, null)).toBe(false);
    expect(isOnSale(1000, undefined)).toBe(false);
    expect(isOnSale(1000, 1500.5)).toBe(false);
    expect(isOnSale(1000, Number.NaN)).toBe(false);
  });
});

describe('saleDisplay', () => {
  it('formats the was-price and the savings from minor units', () => {
    expect(saleDisplay(1999, 2999, 'usd')).toEqual({ compareAtPrice: '$29.99', savings: '$10.00' });
  });
  it('honors zero-decimal currencies', () => {
    expect(saleDisplay(1000, 1500, 'jpy')).toEqual({ compareAtPrice: '¥1,500', savings: '¥500' });
  });
  it('is null when it is not a sale', () => {
    expect(saleDisplay(1999, 1999, 'usd')).toBeNull();
    expect(saleDisplay(1999, null, 'usd')).toBeNull();
  });
});

describe('parseCompareAt', () => {
  it('treats blank as no compare-at', () => {
    expect(parseCompareAt('', 1000, 'usd')).toEqual({ value: null });
    expect(parseCompareAt('  ', 1000, 'usd')).toEqual({ value: null });
    expect(parseCompareAt(null, 1000, 'usd')).toEqual({ value: null });
  });
  it('scales major units to minor units', () => {
    expect(parseCompareAt('29.99', 1999, 'usd')).toEqual({ value: 2999 });
    expect(parseCompareAt('1500', 1000, 'jpy')).toEqual({ value: 1500 });
  });
  it('rejects a value that is not higher than the price', () => {
    expect(parseCompareAt('19.99', 1999, 'usd')).toEqual({ error: 'not_higher' });
    expect(parseCompareAt('10', 1999, 'usd')).toEqual({ error: 'not_higher' });
  });
  it('rejects junk and non-positive numbers', () => {
    expect(parseCompareAt('abc', 1000, 'usd')).toEqual({ error: 'invalid' });
    expect(parseCompareAt('-5', 1000, 'usd')).toEqual({ error: 'invalid' });
    expect(parseCompareAt('0', 1000, 'usd')).toEqual({ error: 'invalid' });
    expect(parseCompareAt('Infinity', 1000, 'usd')).toEqual({ error: 'invalid' });
  });
});
