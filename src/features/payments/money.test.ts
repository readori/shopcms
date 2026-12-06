import { describe, expect, it } from 'vitest';
import { amountMatches, decimalStringToMinor, minorToDecimalString } from './money';

describe('minorToDecimalString', () => {
  it('formats by the currency scale without floating point', () => {
    expect(minorToDecimalString(1999, 'USD')).toBe('19.99');
    expect(minorToDecimalString(5, 'USD')).toBe('0.05');
    expect(minorToDecimalString(100, 'CNY')).toBe('1.00');
    expect(minorToDecimalString(1000, 'JPY')).toBe('1000');
    expect(minorToDecimalString(1234, 'bhd')).toBe('1.234');
    // 0.1 + 0.2 style drift cannot happen: pure integer math.
    expect(minorToDecimalString(30, 'USD')).toBe('0.30');
  });
  it('rejects non-integers and negatives', () => {
    expect(() => minorToDecimalString(1.5, 'USD')).toThrow();
    expect(() => minorToDecimalString(-1, 'USD')).toThrow();
  });
});

describe('decimalStringToMinor', () => {
  it('round-trips', () => {
    for (const [minor, cur] of [[1999, 'USD'], [0, 'USD'], [7, 'CNY'], [1000, 'JPY'], [123456, 'EUR']] as const) {
      expect(decimalStringToMinor(minorToDecimalString(minor, cur), cur)).toBe(minor);
    }
  });
  it('accepts short fractions and harmless trailing zeros', () => {
    expect(decimalStringToMinor('12.3', 'USD')).toBe(1230);
    expect(decimalStringToMinor('12', 'USD')).toBe(1200);
    expect(decimalStringToMinor('12.500', 'USD')).toBe(1250);
  });
  it('rejects extra precision and junk', () => {
    expect(decimalStringToMinor('12.345', 'USD')).toBeNull();
    expect(decimalStringToMinor('10.50', 'JPY')).toBeNull();
    expect(decimalStringToMinor('abc', 'USD')).toBeNull();
    expect(decimalStringToMinor('-1.00', 'USD')).toBeNull();
    expect(decimalStringToMinor(12.5, 'USD')).toBeNull();
    expect(decimalStringToMinor('', 'USD')).toBeNull();
  });
});

describe('amountMatches', () => {
  it('requires the same amount and currency', () => {
    expect(amountMatches(1999, 'usd', '19.99', 'USD')).toBe(true);
    expect(amountMatches(1999, 'USD', '19.98', 'USD')).toBe(false);
    expect(amountMatches(1999, 'USD', '19.99', 'EUR')).toBe(false);
    expect(amountMatches(1999, 'USD', '19.99', undefined)).toBe(false);
    expect(amountMatches(1999, 'USD', undefined, 'USD')).toBe(false);
  });
});
