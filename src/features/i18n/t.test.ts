import { describe, expect, it } from 'vitest';
import { en } from './messages/en';
import { zh } from './messages/zh';
import { statusLabel, t, tn } from './t';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('t', () => {
  it('returns the message for each locale', () => {
    expect(t('en', 'product.addToCart')).toBe('Add to cart');
    expect(t('zh', 'product.addToCart')).toBe('加入购物车');
    expect(t('zh', 'product.buyNow')).toBe('立即购买');
    expect(t('zh', 'product.soldOut')).toBe('已售罄');
    expect(t('zh', 'product.lowStock')).toBe('库存紧张');
  });

  it('interpolates {name} params', () => {
    expect(t('en', 'layout.defaultDescription', { store: 'QIWU' })).toBe('Shop QIWU.');
    expect(t('zh', 'cart.onlyAvailable', { n: 3 })).toBe('仅剩 3 件');
    expect(t('en', 'search.titleQuery', { q: 'tea' })).toBe('Search: tea');
  });

  it('leaves unknown placeholders and does not re-interpolate values', () => {
    expect(t('en', 'cart.each')).toBe('{price} each');
    expect(t('en', 'cart.each', { price: '{n}' })).toBe('{n} each');
  });

  it('falls back to English, then to the key', () => {
    // @ts-expect-error unknown locale at runtime
    expect(t('fr', 'product.buyNow')).toBe('Buy now');
    // @ts-expect-error unknown key at runtime
    expect(t('zh', 'no.such.key')).toBe('no.such.key');
  });

  it('picks plural forms', () => {
    expect(tn('en', 'checkout.items', 1)).toBe('1 item');
    expect(tn('en', 'checkout.items', 2)).toBe('2 items');
    expect(tn('zh', 'checkout.items', 2)).toBe('2 件商品');
    expect(tn('en', 'search.results', 1, { q: 'x' })).toBe('1 result for “x”');
  });

  it('keeps stored order statuses readable', () => {
    expect(statusLabel('en', 'paid')).toBe('paid');
    expect(statusLabel('zh', 'paid')).toBe('已支付');
    expect(statusLabel('zh', 'weird')).toBe('weird');
  });
});

describe('zh catalog', () => {
  const enKeys = Object.keys(en).sort();

  it('has exactly the keys en has', () => {
    expect(Object.keys(zh).sort()).toEqual(enKeys);
  });

  it('has no empty strings', () => {
    for (const [key, value] of Object.entries(zh)) {
      expect(value.trim(), key).not.toBe('');
    }
  });

  it('uses the same placeholders as en for every key', () => {
    for (const key of enKeys) {
      const k = key as keyof typeof en;
      expect(placeholders(zh[k]), key).toEqual(placeholders(en[k]));
    }
  });
});
