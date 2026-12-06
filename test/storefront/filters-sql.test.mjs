import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { storefrontFilterClause, parseStorefrontFilters } from '../../src/features/storefront/filters';
import { CARD_EXTRA_COLUMNS } from '../../src/features/reviews/sql';
import { buildProductCard } from '../../src/features/storefront/productCard';
import { storeOrderByClause } from '../../src/features/products/sort';

// The storefront filter SQL against a real SQLite (node:sqlite, no Cloudflare
// runtime) with EVERY migration applied (ADR-002 §3). Variant products are the
// point: the card shows the cheapest active variant and calls the product in
// stock when any active variant is, so the filters must judge the same thing —
// and the list and the count must agree.

const db = new DatabaseSync(':memory:');
const dir = new URL('../../migrations/', import.meta.url);
for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
  db.exec(readFileSync(new URL(file, dir), 'utf8'));
}

let count = 0;
function addProduct(slug, price, stock) {
  count++;
  return Number(
    db
      .prepare(
        `INSERT INTO products (public_id, name, slug, price_cents, stock, active)
         VALUES (?, ?, ?, ?, ?, 1)`,
      )
      .run(`prod_${slug}`, slug, slug, price, stock).lastInsertRowid,
  );
}
function addVariant(productId, label, price, stock, active = 1) {
  db.prepare(
    `INSERT INTO product_variants (product_id, label, price_cents, stock, active)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(productId, label, price, stock, active);
}

addProduct('plain-in', 2000, 4);
addProduct('plain-out', 2000, 0);
// Base stock 0 but an in-stock variant: in stock.
const stockless = addProduct('variant-instock', 3000, 0);
addVariant(stockless, 'S', 3000, 0);
addVariant(stockless, 'M', 3200, 7);
// Base price 50, cheapest variant 5.
const cheap = addProduct('variant-cheap', 5000, 9);
addVariant(cheap, 'A', 500, 3);
addVariant(cheap, 'B', 5000, 3);
// Every active variant sold out although products.stock > 0: out.
const sold = addProduct('variant-soldout', 1000, 9);
addVariant(sold, 'A', 1000, 0);
// An inactive variant influences neither price nor stock.
const ghost = addProduct('variant-ghost', 4000, 0);
addVariant(ghost, 'old', 100, 50, 0);

const NONE = { min: null, max: null, inStock: false, categories: [] };

function run(filters, currency = 'usd') {
  const clause = storefrontFilterClause({ ...NONE, ...filters }, currency);
  const list = (
    db
      .prepare(`SELECT p.slug FROM products p WHERE p.active = 1${clause.sql} ORDER BY p.slug`)
      .all(...clause.params)
  ).map((r) => r.slug);
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM products p WHERE p.active = 1${clause.sql}`)
      .get(...clause.params)
  ).n;
  expect(total, 'count and list must agree').toBe(list.length);
  return list;
}

const parsed = (qs) =>
  parseStorefrontFilters(new URLSearchParams(qs), { allowCategories: true, currency: 'usd' });

describe('storefront filters against SQLite with every migration', () => {
  it('no filter returns everything', () => {
    expect(run({})).toHaveLength(count);
  });

  it('stock=in: an in-stock variant counts even when products.stock is 0', () => {
    const slugs = run({ inStock: true });
    expect(slugs).toContain('variant-instock');
    expect(slugs).toContain('variant-cheap');
    expect(slugs).toContain('plain-in');
  });

  it('stock=in: sold-out variants are out whatever products.stock says; plain uses p.stock', () => {
    const slugs = run({ inStock: true });
    expect(slugs).not.toContain('variant-soldout');
    expect(slugs).not.toContain('plain-out');
    expect(slugs).not.toContain('variant-ghost'); // inactive variant stock does not count
  });

  it('max uses the cheapest active variant, not the base price', () => {
    expect(run({ max: 9 })).toEqual(['variant-cheap']); // base 50, cheapest variant 5
    expect(run({ max: 10 })).toEqual(['variant-cheap', 'variant-soldout']);
  });

  it('min uses the cheapest active variant, not the base price', () => {
    const slugs = run({ min: 40 });
    expect(slugs).not.toContain('variant-cheap'); // cheapest variant is 5
    expect(slugs).toContain('variant-ghost'); // inactive variant ignored: base 40
  });

  it('decimal bounds select on exact minor units', () => {
    expect(run(parsed('min=4.99&max=5'))).toEqual(['variant-cheap']);
    expect(run(parsed('max=4.99'))).toEqual([]);
  });

  it('a combined range + stock filter agrees between list and count', () => {
    expect(run({ min: 5, max: 20, inStock: true })).toEqual(['plain-in', 'variant-cheap']);
  });

  it('the card shows the price and availability the filters judged', () => {
    const rows = db
      .prepare(
        `SELECT p.*, ${CARD_EXTRA_COLUMNS}
           FROM products p
           LEFT JOIN (SELECT 0 AS product_id, 0 AS rating_avg, 0 AS rating_count) rv
                  ON rv.product_id = p.id
          WHERE p.active = 1`,
      )
      .all();
    const card = (slug) =>
      buildProductCard(rows.find((r) => r.slug === slug), { currency: 'usd' });
    expect(card('variant-cheap').formattedPrice).toBe('$5.00');
    expect(card('variant-instock').formattedPrice).toBe('$30.00');
    expect(card('variant-ghost').formattedPrice).toBe('$40.00');
    expect(card('variant-soldout').inStock).toBe(false);
    const inStock = new Set(run({ inStock: true }));
    for (const r of rows) expect(card(r.slug).inStock, r.slug).toBe(inStock.has(r.slug));
  });

  it('price sort orders by the effective price, also under SELECT DISTINCT', () => {
    const order = storeOrderByClause('price', 'asc');
    const rows = db
      .prepare(
        `SELECT DISTINCT p.*, ${CARD_EXTRA_COLUMNS}
           FROM products p
           LEFT JOIN (SELECT product_id, AVG(rating) AS rating_avg, COUNT(*) AS rating_count
                        FROM reviews WHERE status = 'approved' GROUP BY product_id) rv
             ON rv.product_id = p.id
          WHERE p.active = 1
          ORDER BY ${order}`,
      )
      .all()
      .map((r) => r.slug);
    // variant-cheap (from 5.00) sorts first although its base price is 50.00.
    expect(rows[0]).toBe('variant-cheap');
    expect(rows.indexOf('variant-cheap')).toBeLessThan(rows.indexOf('plain-in'));
  });
});
