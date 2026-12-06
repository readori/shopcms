// @ts-nocheck -- node:sqlite / node:fs have no typings here (no @types/node in this repo); the file is test-only.
// The real upsert SQL and the real 0052 migration, run on node:sqlite behind a
// minimal D1 shim. Proves the ordering rules without a Worker: it is plain SQL.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { upsertDispute } from './db';
import type { DisputeSyncInput } from '../payments/provider';

function d1(sqlite: DatabaseSync): D1Database {
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => (sqlite.prepare(sql).get(...(args as never[])) as never) ?? null,
    run: async () => void sqlite.prepare(sql).run(...(args as never[])),
    all: async () => ({ results: sqlite.prepare(sql).all(...(args as never[])) }),
  });
  return { prepare: (sql: string) => stmt(sql) } as unknown as D1Database;
}

let sqlite: DatabaseSync;
let db: D1Database;

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(
    `CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, provider_payment_id TEXT);
     INSERT INTO orders (provider_payment_id) VALUES ('pi_1');`,
  );
  sqlite.exec(readFileSync(new URL('../../../migrations/0052_order_disputes.sql', import.meta.url), 'utf8'));
  db = d1(sqlite);
});

const ev = (over: Partial<DisputeSyncInput> = {}): DisputeSyncInput => ({
  provider: 'stripe',
  providerDisputeId: 'dp_1',
  eventId: 'evt_1',
  eventType: 'charge.dispute.created',
  eventAt: 100,
  status: 'open',
  reason: 'fraudulent',
  amountCents: 5000,
  currency: 'usd',
  evidenceDueBy: '2026-12-20T00:00:00.000Z',
  providerPaymentId: 'pi_1',
  providerChargeId: 'ch_1',
  fundsWithdrawn: null,
  ...over,
});

const count = () => (sqlite.prepare('SELECT COUNT(*) n FROM order_disputes').get() as { n: number }).n;

describe('upsertDispute', () => {
  it('inserts once per (provider, dispute id) and correlates the order inside the statement', async () => {
    const row = await upsertDispute(db, ev());
    expect(row).toMatchObject({ order_id: 1, status: 'open', amount_cents: 5000 });
    await upsertDispute(db, ev({ eventId: 'evt_dup' }));
    expect(count()).toBe(1);
  });

  it('keeps an unmatched dispute with a NULL order', async () => {
    const row = await upsertDispute(db, ev({ providerPaymentId: 'pi_unknown' }));
    expect(row.order_id).toBeNull();
    expect(count()).toBe(1);
    const none = await upsertDispute(db, ev({ providerDisputeId: 'dp_2', providerPaymentId: null }));
    expect(none.order_id).toBeNull();
  });

  it('a newer event advances the status; an older one never overwrites it', async () => {
    await upsertDispute(db, ev({ eventAt: 100 }));
    const closed = await upsertDispute(db, ev({ eventAt: 300, status: 'lost', eventId: 'evt_closed' }));
    expect(closed.status).toBe('lost');
    const stale = await upsertDispute(
      db,
      ev({ eventAt: 200, status: 'open', reason: 'general', amountCents: 1, eventId: 'evt_stale' }),
    );
    expect(stale).toMatchObject({
      status: 'lost',
      reason: 'fraudulent',
      amount_cents: 5000,
      last_event_id: 'evt_closed',
      event_at: 300,
    });
  });

  it('at an equal timestamp a final status beats an interim one, in either arrival order', async () => {
    await upsertDispute(db, ev({ eventAt: 100, status: 'lost' }));
    expect((await upsertDispute(db, ev({ eventAt: 100, status: 'open', eventId: 'x' }))).status).toBe('lost');
    await upsertDispute(db, ev({ providerDisputeId: 'dp_b', eventAt: 100, status: 'open' }));
    expect((await upsertDispute(db, ev({ providerDisputeId: 'dp_b', eventAt: 100, status: 'won' }))).status).toBe('won');
  });

  it('a null field on a newer event does not erase what is known', async () => {
    await upsertDispute(db, ev());
    const row = await upsertDispute(db, ev({ eventAt: 200, reason: null, amountCents: null, evidenceDueBy: null }));
    expect(row).toMatchObject({ reason: 'fraudulent', amount_cents: 5000, evidence_due_by: '2026-12-20T00:00:00.000Z' });
  });

  it('funds flag has its own clock: withdrawn after lost still lands, an older reinstated does not undo it', async () => {
    await upsertDispute(db, ev({ eventAt: 300, status: 'lost', fundsWithdrawn: null }));
    const withdrawn = await upsertDispute(
      db,
      ev({ eventAt: 250, status: 'open', fundsWithdrawn: true, eventId: 'w' }),
    );
    // status stays lost (event is older) but the funds movement is recorded.
    expect(withdrawn).toMatchObject({ status: 'lost', funds_withdrawn: 1 });
    const olderReinstated = await upsertDispute(
      db,
      ev({ eventAt: 200, fundsWithdrawn: false, eventId: 'r' }),
    );
    expect(olderReinstated.funds_withdrawn).toBe(1);
    const newerReinstated = await upsertDispute(db, ev({ eventAt: 400, fundsWithdrawn: false, eventId: 'r2' }));
    expect(newerReinstated.funds_withdrawn).toBe(0);
  });

  it('never moves an existing order link', async () => {
    sqlite.exec(`INSERT INTO orders (provider_payment_id) VALUES ('pi_2')`);
    await upsertDispute(db, ev());
    const row = await upsertDispute(db, ev({ eventAt: 200, providerPaymentId: 'pi_2' }));
    expect(row.order_id).toBe(1);
  });

  it('rejects an unknown status at the schema level', async () => {
    await expect(upsertDispute(db, ev({ status: 'bogus' as never }))).rejects.toThrow();
  });
});
