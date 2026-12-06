import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { syncProviderRefund } from '../../src/features/refunds/db.ts';
import { persistRefundEvent, applyRefundEvent } from '../../src/features/refunds/sync.ts';
import { upsertDispute } from '../../src/features/disputes/db.ts';
import { applyDisputeEvent } from '../../src/features/disputes/sync.ts';

// Disputes and PayPal refund sync against a real D1 and the real 0052
// migration. The orders/refunds tables are the post-0025 shape refunds.mjs uses.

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

const oneLine = (sql) => sql.replace(/\s+/g, ' ').trim();

try {
  const db = await mf.getD1Database('DB');
  for (const sql of [
    `CREATE TABLE orders (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       public_id TEXT UNIQUE,
       provider_session_id TEXT UNIQUE,
       amount_total_cents INTEGER NOT NULL,
       currency TEXT NOT NULL DEFAULT 'usd',
       status TEXT NOT NULL DEFAULT 'pending',
       payment_method TEXT,
       provider_payment_id TEXT,
       provider_refunded_cents INTEGER NOT NULL DEFAULT 0,
       external_refunded_cents INTEGER NOT NULL DEFAULT 0,
       refund_review_reason TEXT,
       refund_reviewed_at TEXT,
       refund_reviewed_by TEXT,
       created_at TEXT NOT NULL DEFAULT (datetime('now')),
       refunded_cents INTEGER GENERATED ALWAYS AS (
         MIN(amount_total_cents, provider_refunded_cents + external_refunded_cents)
       ) VIRTUAL
     )`,
    `CREATE TABLE refunds (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       public_id TEXT NOT NULL UNIQUE,
       order_id INTEGER NOT NULL REFERENCES orders(id),
       kind TEXT NOT NULL,
       status TEXT NOT NULL DEFAULT 'pending',
       amount_cents INTEGER NOT NULL,
       provider TEXT,
       provider_refund_id TEXT,
       provider_event_id TEXT,
       reason TEXT,
       note TEXT,
       created_by TEXT,
       idempotency_key TEXT NOT NULL UNIQUE,
       reverses_refund_id INTEGER UNIQUE REFERENCES refunds(id),
       created_at TEXT NOT NULL DEFAULT (datetime('now')),
       updated_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`,
    `CREATE TABLE refund_sync_events (
       provider_event_id TEXT PRIMARY KEY,
       provider TEXT NOT NULL,
       provider_payment_id TEXT,
       provider_charge_id TEXT,
       cumulative_refunded_cents INTEGER NOT NULL,
       currency TEXT,
       status TEXT NOT NULL DEFAULT 'pending',
       attempts INTEGER NOT NULL DEFAULT 0,
       last_error TEXT,
       created_at TEXT NOT NULL DEFAULT (datetime('now')),
       processed_at TEXT
     )`,
    `CREATE UNIQUE INDEX refunds_provider_refund ON refunds (provider, provider_refund_id) WHERE provider_refund_id IS NOT NULL`,
    `CREATE UNIQUE INDEX refunds_provider_event ON refunds (provider, provider_event_id) WHERE provider_event_id IS NOT NULL`,
  ]) {
    await db.exec(oneLine(sql));
  }

  // The REAL migration, statement by statement (exec() splits on newlines).
  const migration = readFileSync(new URL('../../migrations/0052_order_disputes.sql', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  for (const stmt of migration.split(';').map((s) => s.trim()).filter(Boolean)) {
    await db.exec(oneLine(stmt));
  }

  let seq = 0;
  const newOrder = async ({ total = 10000, method = 'stripe', pay = null, session = null, currency = 'usd', external = 0 } = {}) => {
    seq++;
    await db
      .prepare(
        `INSERT INTO orders (public_id, provider_session_id, amount_total_cents, currency, status, payment_method, provider_payment_id, external_refunded_cents)
         VALUES (?, ?, ?, ?, 'paid', ?, ?, ?)`,
      )
      .bind(`ord-${seq}`, session ?? `sess-${seq}`, total, currency, method, pay ?? `pay-${seq}`, external)
      .run();
    const row = await db.prepare('SELECT id, provider_payment_id AS pay FROM orders WHERE public_id = ?').bind(`ord-${seq}`).first();
    return { id: row.id, pay: row.pay };
  };
  const order = (id) =>
    db
      .prepare('SELECT refunded_cents r, provider_refunded_cents p, status, refund_review_reason review FROM orders WHERE id = ?')
      .bind(id)
      .first();
  const disputeRow = (id) => db.prepare('SELECT * FROM order_disputes WHERE provider_dispute_id = ?').bind(id).first();
  const ledger = (id) =>
    db.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount_cents),0) s FROM refunds WHERE order_id = ? AND status = 'succeeded'").bind(id).first();

  let evSeq = 0;
  const ev = (over) => ({
    provider: 'stripe',
    providerDisputeId: 'dp_default',
    eventId: `evt_${++evSeq}`,
    eventType: 'charge.dispute.created',
    eventAt: 1000,
    status: 'open',
    reason: 'fraudulent',
    amountCents: 10000,
    currency: 'usd',
    evidenceDueBy: '2026-12-20T00:00:00.000Z',
    providerPaymentId: null,
    providerChargeId: 'ch_1',
    fundsWithdrawn: null,
    ...over,
  });

  console.log('dispute rows');

  await check('insert, update, and an older event is ignored', async () => {
    const o = await newOrder();
    const base = { providerDisputeId: 'dp_order', providerPaymentId: o.pay };
    const created = await upsertDispute(db, ev({ ...base, eventAt: 1000 }));
    assert.equal(created.order_id, o.id);
    assert.equal(created.status, 'open');
    const updated = await upsertDispute(db, ev({ ...base, eventAt: 2000, status: 'lost', eventType: 'charge.dispute.closed' }));
    assert.equal(updated.status, 'lost');
    const stale = await upsertDispute(db, ev({ ...base, eventAt: 1500, status: 'open', reason: 'general' }));
    assert.equal(stale.status, 'lost');
    assert.equal(stale.reason, 'fraudulent');
    const n = await db.prepare('SELECT COUNT(*) n FROM order_disputes WHERE provider_dispute_id = ?').bind('dp_order').first();
    assert.equal(n.n, 1);
  });

  await check('UNIQUE (provider, provider_dispute_id): same id on another provider is a separate row', async () => {
    await upsertDispute(db, ev({ providerDisputeId: 'shared-id', provider: 'paypal', providerPaymentId: null }));
    await upsertDispute(db, ev({ providerDisputeId: 'shared-id', provider: 'stripe', providerPaymentId: null }));
    const n = await db.prepare("SELECT COUNT(*) n FROM order_disputes WHERE provider_dispute_id = 'shared-id'").first();
    assert.equal(n.n, 2);
  });

  await check('an unmatched dispute is kept and acked, then links once the order can be found', async () => {
    const o = await newOrder({ pay: null, session: 'cs_legacy' });
    await db.prepare('UPDATE orders SET provider_payment_id = NULL WHERE id = ?').bind(o.id).run();
    const input = ev({ providerDisputeId: 'dp_legacy', providerPaymentId: 'pi_legacy' });
    const first = await applyDisputeEvent(db, input); // no lookup available
    assert.equal(first.matched, false);
    assert.equal(first.dispute.order_id, null);
    const second = await applyDisputeEvent(db, { ...input, eventAt: 1100, eventId: 'again' }, {
      findSessionIdForPayment: async (pi) => (pi === 'pi_legacy' ? 'cs_legacy' : null),
    });
    assert.equal(second.matched, true);
    assert.equal(second.dispute.order_id, o.id);
    const stored = await db.prepare('SELECT provider_payment_id p FROM orders WHERE id = ?').bind(o.id).first();
    assert.equal(stored.p, 'pi_legacy');
  });

  console.log('reconciliation');

  await check('lost + funds_withdrawn reconciles the refunded amount (withdrawn arriving after lost)', async () => {
    const o = await newOrder({ total: 10000 });
    const base = { providerDisputeId: 'dp_lost', providerPaymentId: o.pay };
    const lost = await applyDisputeEvent(db, ev({ ...base, eventAt: 3000, status: 'lost', eventType: 'charge.dispute.closed' }));
    assert.equal(lost.reconciledDeltaCents, 0, 'lost alone moves nothing without funds withdrawn');
    assert.equal((await order(o.id)).r, 0);
    const withdrawn = await applyDisputeEvent(
      db,
      ev({ ...base, eventAt: 2000, status: 'open', fundsWithdrawn: true, eventType: 'charge.dispute.funds_withdrawn' }),
    );
    assert.equal(withdrawn.dispute.status, 'lost', 'the older funds event does not reopen it');
    assert.equal(withdrawn.reconciledDeltaCents, 10000);
    const after = await order(o.id);
    assert.equal(after.r, 10000);
    assert.equal(after.p, 10000);
    assert.equal(after.status, 'refunded');
    // replay changes nothing
    const replay = await applyDisputeEvent(db, ev({ ...base, eventAt: 2000, fundsWithdrawn: true }));
    assert.equal(replay.reconciledDeltaCents, 0);
    assert.equal((await ledger(o.id)).s, 10000);
  });

  await check('an open dispute with funds withdrawn changes nothing yet; won/reinstated leaves the order intact', async () => {
    const o = await newOrder();
    const base = { providerDisputeId: 'dp_won', providerPaymentId: o.pay };
    await applyDisputeEvent(db, ev({ ...base, eventAt: 100, fundsWithdrawn: true, eventType: 'charge.dispute.funds_withdrawn' }));
    assert.equal((await order(o.id)).r, 0);
    await applyDisputeEvent(db, ev({ ...base, eventAt: 200, fundsWithdrawn: false, eventType: 'charge.dispute.funds_reinstated' }));
    const won = await applyDisputeEvent(db, ev({ ...base, eventAt: 300, status: 'won', eventType: 'charge.dispute.closed' }));
    assert.equal(won.dispute.status, 'won');
    const after = await order(o.id);
    assert.deepEqual({ r: after.r, status: after.status, review: after.review }, { r: 0, status: 'paid', review: null });
  });

  await check('a merchant refund followed by a dispute loss is not double counted', async () => {
    const full = await newOrder({ total: 10000 });
    await syncProviderRefund(db, { orderId: full.id, cumulativeRefundedCents: 10000, provider: 'stripe', idempotencyKey: `admin:${full.id}` });
    const lostFull = await applyDisputeEvent(
      db,
      ev({ providerDisputeId: 'dp_after_full', providerPaymentId: full.pay, eventAt: 500, status: 'lost', fundsWithdrawn: true }),
    );
    assert.equal(lostFull.reconciledDeltaCents, 0);
    assert.equal((await order(full.id)).r, 10000);
    assert.equal((await ledger(full.id)).s, 10000, 'ledger holds one 10000, not 20000');
    assert.equal((await order(full.id)).review, null);

    const part = await newOrder({ total: 10000 });
    await syncProviderRefund(db, { orderId: part.id, cumulativeRefundedCents: 3000, provider: 'stripe', idempotencyKey: `admin:${part.id}` });
    const lostPart = await applyDisputeEvent(
      db,
      ev({ providerDisputeId: 'dp_after_part', providerPaymentId: part.pay, eventAt: 500, status: 'lost', fundsWithdrawn: true }),
    );
    assert.equal(lostPart.reconciledDeltaCents, 7000);
    assert.equal((await order(part.id)).p, 10000, 'absolute: 10000 taken back in total, not 3000 + 10000');
    assert.equal((await ledger(part.id)).s, 10000);
  });

  await check('a loss on top of a hand-recorded refund opens the over-refund review instead of hiding it', async () => {
    const o = await newOrder({ total: 10000, external: 4000 });
    const res = await applyDisputeEvent(
      db,
      ev({ providerDisputeId: 'dp_ext', providerPaymentId: o.pay, status: 'lost', fundsWithdrawn: true }),
    );
    assert.equal(res.reviewReason, 'exceeds_order_total');
    assert.equal((await order(o.id)).review, 'exceeds_order_total');
  });

  await check('a currency mismatch is flagged and the totals are untouched', async () => {
    const o = await newOrder({ currency: 'usd' });
    const res = await applyDisputeEvent(
      db,
      ev({ providerDisputeId: 'dp_cur', providerPaymentId: o.pay, status: 'lost', fundsWithdrawn: true, currency: 'eur' }),
    );
    assert.equal(res.reviewReason, 'currency_mismatch');
    assert.equal((await order(o.id)).r, 0);
  });

  await check('funds reinstated after a counted loss flags a review and never lowers the total', async () => {
    const o = await newOrder();
    const base = { providerDisputeId: 'dp_overturn', providerPaymentId: o.pay };
    await applyDisputeEvent(db, ev({ ...base, eventAt: 100, status: 'lost', fundsWithdrawn: true }));
    assert.equal((await order(o.id)).r, 10000);
    const res = await applyDisputeEvent(db, ev({ ...base, eventAt: 900, status: 'won', fundsWithdrawn: false }));
    assert.equal(res.reviewReason, 'dispute_funds_reinstated');
    assert.equal((await order(o.id)).r, 10000);
  });

  console.log('PayPal refund sync');

  await check('webhook refunds are absolute and idempotent: replay, duplicate and out-of-order are no-ops', async () => {
    const o = await newOrder({ method: 'paypal', pay: 'CAP-A', total: 5000, currency: 'usd' });
    const e = (eventId, cents) => ({ eventId, providerPaymentId: 'CAP-A', providerChargeId: null, cumulativeRefundedCents: cents, currency: 'usd' });
    const apply = async (input) => {
      await persistRefundEvent(db, 'paypal', input);
      return applyRefundEvent(db, 'paypal', input);
    };
    const first = await apply(e('WH-1', 1000));
    assert.equal(first.status, 'processed');
    assert.equal(first.deltaCents, 1000);
    const second = await apply(e('WH-2', 1550));
    assert.equal(second.deltaCents, 550);
    assert.equal((await apply(e('WH-2', 1550))).status, 'no_change', 'same event redelivered');
    assert.equal((await apply(e('WH-1', 1000))).status, 'no_change', 'older event after a newer one');
    assert.equal((await apply(e('WH-3', 1550))).status, 'no_change', 'new event id, same total');
    const state = await order(o.id);
    assert.equal(state.p, 1550);
    assert.equal(state.status, 'paid');
    assert.equal((await ledger(o.id)).s, 1550);
  });

  await check('the admin Refund button and its PAYMENT.CAPTURE.REFUNDED webhook count once', async () => {
    const o = await newOrder({ method: 'paypal', pay: 'CAP-B', total: 5000 });
    // What /api/admin/orders/[id] does after provider.refund() succeeds.
    await syncProviderRefund(db, { orderId: o.id, cumulativeRefundedCents: 5000, provider: 'paypal', idempotencyKey: `admin:provider-refund:${o.id}:5000` });
    const input = { eventId: 'WH-B', providerPaymentId: 'CAP-B', providerChargeId: null, cumulativeRefundedCents: 5000, currency: 'usd' };
    await persistRefundEvent(db, 'paypal', input);
    const out = await applyRefundEvent(db, 'paypal', input);
    assert.equal(out.status, 'no_change');
    const state = await order(o.id);
    assert.equal(state.r, 5000);
    assert.equal(state.status, 'refunded');
    assert.equal((await ledger(o.id)).n, 1);
  });

  await check('a PayPal reversal (full) via refund sync + dispute row lands once', async () => {
    const o = await newOrder({ method: 'paypal', pay: 'CAP-C', total: 5000 });
    const input = { eventId: 'WH-C', providerPaymentId: 'CAP-C', providerChargeId: null, cumulativeRefundedCents: 5000, currency: 'usd' };
    await persistRefundEvent(db, 'paypal', input);
    await applyRefundEvent(db, 'paypal', input);
    const res = await applyDisputeEvent(db, {
      provider: 'paypal', providerDisputeId: 'reversal:CAP-C', eventId: 'WH-C', eventType: 'PAYMENT.CAPTURE.REVERSED',
      eventAt: 5000, status: 'lost', reason: 'CAPTURE_REVERSED', amountCents: 5000, currency: 'usd',
      evidenceDueBy: null, providerPaymentId: 'CAP-C', fundsWithdrawn: true,
    });
    assert.equal(res.reconciledDeltaCents, 0);
    assert.equal((await order(o.id)).r, 5000);
    assert.equal((await ledger(o.id)).s, 5000);
    assert.equal((await disputeRow('reversal:CAP-C')).status, 'lost');
  });

  await check('a PayPal refund for an unknown capture is kept as unmatched', async () => {
    const input = { eventId: 'WH-U', providerPaymentId: 'CAP-NOPE', providerChargeId: null, cumulativeRefundedCents: 100, currency: 'usd' };
    await persistRefundEvent(db, 'paypal', input);
    const out = await applyRefundEvent(db, 'paypal', input);
    assert.equal(out.status, 'unmatched');
    const row = await db.prepare("SELECT status FROM refund_sync_events WHERE provider_event_id = 'WH-U'").first();
    assert.equal(row.status, 'unmatched');
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} dispute check(s) failed`);
  process.exit(1);
}
console.log('\ndisputes + PayPal refund sync: all checks passed');
