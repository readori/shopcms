import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import {
  insertReview,
  setReviewStatus,
  listApprovedReviews,
  listReviews,
  getRating,
  countReviewsByStatus,
  cardExtrasByProductId,
  reviewedProductIds,
} from '../../src/features/reviews/db.ts';
import { RATING_AGGREGATE_JOIN } from '../../src/features/reviews/sql.ts';

// Verified-purchase reviews against a real D1 (ADR-002 §2). What a mocked DB
// cannot show: that the single INSERT really refuses unpaid/refunded orders and
// products that are not on the order, that a duplicate is a silent no-op, and
// that no public number ever counts a pending or hidden review.
//
// The reviews table is the REAL migration text (0041); the tables it joins are
// hand-rolled to the production shape, matching refunds.mjs / menus.mjs.

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
};

const MIGRATION = readFileSync(
  new URL('../../migrations/0041_sale_price_and_reviews.sql', import.meta.url),
  'utf8',
);
// Whole-line comments first, then split on ';' (see menus.mjs for why that order).
const statements = (sql) =>
  sql
    .split('\n')
    .map((line) => line.replace(/^\s*--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

try {
  const db = await mf.getD1Database('DB');
  for (const t of ['reviews', 'order_items', 'orders', 'product_variants', 'products']) {
    await db.exec(`DROP TABLE IF EXISTS ${t}`);
  }
  for (const sql of [
    `CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, price_cents INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)`,
    `CREATE TABLE product_variants (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, price_cents INTEGER NOT NULL, stock INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, compare_at_price INTEGER)`,
    `CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'pending')`,
    `CREATE TABLE order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, product_id INTEGER, name TEXT NOT NULL, price_cents INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 1)`,
  ]) {
    await db.exec(sql);
  }
  // Only the reviews DDL from 0041 (its ALTERs target tables built elsewhere).
  for (const stmt of statements(MIGRATION).filter((s) => /^CREATE (TABLE|INDEX)/.test(s))) {
    await db.exec(stmt);
  }

  const product = async (slug) => {
    const r = await db
      .prepare('INSERT INTO products (public_id, name, slug) VALUES (?, ?, ?) RETURNING id')
      .bind(`prod_${slug}`, slug, slug)
      .first();
    return r.id;
  };
  const order = async (publicId, status, productIds) => {
    const o = await db
      .prepare('INSERT INTO orders (public_id, status) VALUES (?, ?) RETURNING id')
      .bind(publicId, status)
      .first();
    for (const pid of productIds) {
      await db
        .prepare('INSERT INTO order_items (order_id, product_id, name, price_cents) VALUES (?, ?, ?, 100)')
        .bind(o.id, pid, 'x')
        .run();
    }
    return o.id;
  };
  const input = (over = {}) => ({
    rating: 5,
    authorName: 'Ann',
    body: 'Great',
    locale: 'en',
    ...over,
  });

  const tee = await product('tee');
  const mug = await product('mug');
  const other = await product('other');
  const paidId = await order('ord_paid', 'paid', [tee, mug]);
  await order('ord_pending', 'pending', [tee]);
  await order('ord_refunded', 'refunded', [tee]);

  await check('paid order + product on the order inserts one pending row', async () => {
    assert.equal(await insertReview(db, { ...input(), productId: tee, orderPublicId: 'ord_paid' }), true);
    const rows = (await db.prepare('SELECT * FROM reviews').all()).results;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'pending');
    assert.equal(rows[0].order_id, paidId);
    assert.equal(rows[0].product_id, tee);
    assert.equal(rows[0].locale, 'en');
    assert.match(rows[0].public_id, /^rev/);
  });

  await check('the locale is stored as given', async () => {
    assert.equal(
      await insertReview(db, { ...input({ locale: 'zh' }), productId: mug, orderPublicId: 'ord_paid' }),
      true,
    );
    const row = await db.prepare('SELECT locale FROM reviews WHERE product_id = ?').bind(mug).first();
    assert.equal(row.locale, 'zh');
  });

  await check('a duplicate (order, product) writes nothing and keeps the first review', async () => {
    assert.equal(
      await insertReview(db, { ...input({ rating: 1, body: 'changed' }), productId: tee, orderPublicId: 'ord_paid' }),
      false,
    );
    const rows = (await db.prepare('SELECT rating, body FROM reviews WHERE product_id = ?').bind(tee).all()).results;
    assert.deepEqual(rows, [{ rating: 5, body: 'Great' }]);
  });

  await check('an unpaid order writes nothing', async () => {
    assert.equal(await insertReview(db, { ...input(), productId: tee, orderPublicId: 'ord_pending' }), false);
  });

  await check('a refunded order writes nothing', async () => {
    assert.equal(await insertReview(db, { ...input(), productId: tee, orderPublicId: 'ord_refunded' }), false);
  });

  await check('a product that is not on the order writes nothing', async () => {
    assert.equal(await insertReview(db, { ...input(), productId: other, orderPublicId: 'ord_paid' }), false);
  });

  await check('an unknown order writes nothing', async () => {
    assert.equal(await insertReview(db, { ...input(), productId: tee, orderPublicId: 'ord_nope' }), false);
  });

  await check('only the two valid reviews exist, both pending', async () => {
    const counts = await countReviewsByStatus(db);
    assert.deepEqual(counts, { pending: 2, approved: 0, hidden: 0 });
    assert.deepEqual([...(await reviewedProductIds(db, paidId))].sort(), [tee, mug].sort());
  });

  await check('pending reviews move no public number', async () => {
    assert.equal(await getRating(db, tee), undefined);
    assert.deepEqual(await listApprovedReviews(db, tee), []);
    const extras = await cardExtrasByProductId(db, [tee, mug]);
    assert.equal(extras.get(tee).rating_count, 0);
    assert.equal(extras.get(tee).rating_avg, null);
  });

  const publicIdOf = async (productId) =>
    (await db.prepare('SELECT public_id FROM reviews WHERE product_id = ?').bind(productId).first()).public_id;

  await check('approve exposes the review and returns the product public id', async () => {
    const res = await setReviewStatus(db, await publicIdOf(tee), 'approved');
    assert.deepEqual(res, { productPublicId: 'prod_tee' });
    const row = await db.prepare('SELECT status, moderated_at FROM reviews WHERE product_id = ?').bind(tee).first();
    assert.equal(row.status, 'approved');
    assert.ok(row.moderated_at);
    assert.equal(await countReviewsByStatus(db).then((c) => c.approved), 1);
  });

  await check('aggregates and listing count approved only', async () => {
    // A second, approved review for tee from another paid order (rating 2),
    // plus a hidden one (rating 1) that must not be counted.
    await order('ord_paid2', 'paid', [tee]);
    await order('ord_paid3', 'paid', [tee]);
    assert.equal(await insertReview(db, { ...input({ rating: 2 }), productId: tee, orderPublicId: 'ord_paid2' }), true);
    assert.equal(await insertReview(db, { ...input({ rating: 1 }), productId: tee, orderPublicId: 'ord_paid3' }), true);
    const ids = (await db.prepare("SELECT public_id, rating FROM reviews WHERE product_id = ? ORDER BY id").bind(tee).all()).results;
    await setReviewStatus(db, ids[1].public_id, 'approved'); // rating 2
    await setReviewStatus(db, ids[2].public_id, 'hidden'); // rating 1

    const rating = await getRating(db, tee);
    assert.equal(rating.count, 2);
    assert.equal(rating.value, 3.5); // (5 + 2) / 2; the hidden 1 is excluded
    const listed = await listApprovedReviews(db, tee);
    assert.deepEqual(listed.map((r) => r.rating).sort(), [2, 5]);

    const extras = await cardExtrasByProductId(db, [tee, mug]);
    assert.equal(extras.get(tee).rating_count, 2);
    assert.equal(extras.get(tee).rating_avg, 3.5);
    assert.equal(extras.get(mug).rating_count, 0); // mug's review is still pending

    // The catalog's LEFT JOIN aggregate agrees with the per-product reads.
    const joined = (
      await db
        .prepare(`SELECT p.id, rv.rating_avg, rv.rating_count FROM products p ${RATING_AGGREGATE_JOIN} ORDER BY p.id`)
        .all()
    ).results;
    const byId = Object.fromEntries(joined.map((r) => [r.id, r]));
    assert.equal(byId[tee].rating_count, 2);
    assert.equal(byId[tee].rating_avg, 3.5);
    assert.equal(byId[mug].rating_count, null);
  });

  await check('hide removes an approved review from every public number', async () => {
    await setReviewStatus(db, await publicIdOf(mug), 'approved');
    assert.equal((await getRating(db, mug)).count, 1);
    const res = await setReviewStatus(db, await publicIdOf(mug), 'hidden');
    assert.deepEqual(res, { productPublicId: 'prod_mug' });
    assert.equal(await getRating(db, mug), undefined);
    assert.deepEqual(await listApprovedReviews(db, mug), []);
  });

  await check('setReviewStatus on an unknown review is null', async () => {
    assert.equal(await setReviewStatus(db, 'rev_doesnotexist', 'approved'), null);
  });

  await check('admin listing filters by status and counts match', async () => {
    const counts = await countReviewsByStatus(db);
    assert.deepEqual(counts, { pending: 0, approved: 2, hidden: 2 });
    for (const status of ['pending', 'approved', 'hidden']) {
      const rows = await listReviews(db, status, 50, 0);
      assert.equal(rows.length, counts[status], status);
      assert.ok(rows.every((r) => r.status === status));
    }
    assert.equal((await listReviews(db, null, 50, 0)).length, 4);
    const first = (await listReviews(db, 'approved', 50, 0))[0];
    assert.ok(first.product_name && first.order_public_id);
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} review check(s) failed`);
  process.exit(1);
}
console.log('\nreviews: all checks passed');
