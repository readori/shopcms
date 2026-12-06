import { describe, expect, it } from 'vitest';
import { validateVariantCompareAt } from './variants';

const form = (rows: Array<[label: string, price: string, compare: string]>) => {
  const f = new FormData();
  for (const [label, price, compare] of rows) {
    f.append('v_label', label);
    f.append('v_price', price);
    f.append('v_compare', compare);
  }
  return f;
};

describe('validateVariantCompareAt', () => {
  it('accepts blank and higher compare-at prices', () => {
    expect(validateVariantCompareAt(form([['S', '10', ''], ['M', '10', '12.50']]), 'usd')).toBeNull();
  });
  it('rejects equal, lower and junk values, naming the row', () => {
    expect(validateVariantCompareAt(form([['S', '10', '10']]), 'usd')).toMatch(/^Variant 1:.*higher/);
    expect(validateVariantCompareAt(form([['S', '10', ''], ['M', '10', '5']]), 'usd')).toMatch(/^Variant 2:/);
    expect(validateVariantCompareAt(form([['S', '10', 'x']]), 'usd')).toMatch(/positive number/);
  });
  it('ignores the blank template row', () => {
    expect(validateVariantCompareAt(form([['', '', '5']]), 'usd')).toBeNull();
  });
});
