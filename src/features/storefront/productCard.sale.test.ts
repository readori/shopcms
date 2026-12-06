import { describe, expect, it } from 'vitest';
import { buildProductCard } from './productCard';
import type { Product } from '../products/db';

const product = (over: Partial<Product> = {}): Product => ({
  id: 1,
  public_id: 'prod_k7m2qx8vn6',
  name: 'Mug',
  slug: 'mug',
  description: null,
  price_cents: 2000,
  currency: 'usd',
  image_key: null,
  file_key: null,
  file_name: null,
  file_mime: null,
  file_size_bytes: null,
  stock: 5,
  active: 1,
  variant_label: null,
  weight_grams: null,
  requires_shipping: 1,
  related_ids: null,
  created_at: '2026-01-01 00:00:00',
  ...over,
});
const card = (p: Product) => buildProductCard(p, { currency: 'usd' });

describe('card sale price', () => {
  it('adds formatted compareAtPrice, savings and onSale for a real sale', () => {
    const c = card(product({ compare_at_price: 2500 }));
    expect(c.compareAtPrice).toBe('$25.00');
    expect(c.savings).toBe('$5.00');
    expect(c.onSale).toBe(true);
    expect(c.formattedPrice).toBe('$20.00'); // the price charged, always
  });

  it('shows nothing when compare-at is missing, equal or lower', () => {
    for (const compare of [null, undefined, 2000, 1500]) {
      const c = card(product({ compare_at_price: compare }));
      expect(c).not.toHaveProperty('compareAtPrice');
      expect(c).not.toHaveProperty('savings');
      expect(c).not.toHaveProperty('onSale');
    }
  });

  it('a product with variants gets a badge, never a struck-through single price', () => {
    const c = card(
      product({ compare_at_price: 2500, variant_count: 3, variant_sale_count: 1 }),
    );
    expect(c.onSale).toBe(true);
    expect(c).not.toHaveProperty('compareAtPrice');
    expect(c).not.toHaveProperty('savings');
  });

  it('variants with no sale mean no badge, even if the product row has a stale compare-at', () => {
    const c = card(product({ compare_at_price: 2500, variant_count: 2, variant_sale_count: 0 }));
    expect(c).not.toHaveProperty('onSale');
  });
});

describe('card rating', () => {
  it('has a rating only when at least one approved review exists', () => {
    expect(card(product())).not.toHaveProperty('rating');
    expect(card(product({ rating_avg: null, rating_count: 0 }))).not.toHaveProperty('rating');
    expect(card(product({ rating_avg: 4.75, rating_count: 12 })).rating).toEqual({
      value: 4.8,
      count: 12,
    });
  });
});

describe('card price and availability for variant products', () => {
  it('shows the cheapest active variant, not the base price', () => {
    const c = card(product({ price_cents: 5000, variant_count: 2, variant_min_price: 500, variant_in_stock_count: 2 }));
    expect(c.formattedPrice).toBe('$5.00');
  });

  it('is in stock when any active variant is, whatever products.stock says', () => {
    expect(card(product({ stock: 0, variant_count: 2, variant_in_stock_count: 1, variant_min_price: 900 })).inStock).toBe(true);
    expect(card(product({ stock: 9, variant_count: 2, variant_in_stock_count: 0, variant_min_price: 900 })).inStock).toBe(false);
  });

  it('keeps the product columns when there are no active variants', () => {
    const c = card(product({ stock: 0, price_cents: 2000, variant_count: 0, variant_min_price: null }));
    expect(c.formattedPrice).toBe('$20.00');
    expect(c.inStock).toBe(false);
  });
});
