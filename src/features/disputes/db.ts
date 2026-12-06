// order_disputes: one row per provider dispute, advanced by verified events.
//
// No runtime bindings and `.ts` import extensions only, because
// test/integration/disputes.mjs imports this under node's type stripping.

import type { DisputeSyncInput } from '../payments/provider';

export interface OrderDispute {
  id: number;
  provider: string;
  provider_dispute_id: string;
  order_id: number | null;
  provider_payment_id: string | null;
  provider_charge_id: string | null;
  status: 'open' | 'won' | 'lost' | 'closed';
  reason: string | null;
  amount_cents: number | null;
  currency: string | null;
  evidence_due_by: string | null;
  funds_withdrawn: number;
  funds_event_at: number;
  reconciled_cents: number;
  event_at: number;
  last_event_id: string | null;
  last_event_type: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Tie-break for two events with the same timestamp: a final answer beats an interim one. */
const rank = (col: string) =>
  `CASE ${col} WHEN 'open' THEN 0 WHEN 'closed' THEN 1 ELSE 2 END`;

/**
 * True when the incoming event is at least as new as what the row holds. Every
 * status-derived column is guarded by this same expression, so an older event
 * changes nothing (SET expressions all read the pre-update row).
 */
const NEWER =
  `(excluded.event_at > order_disputes.event_at OR ` +
  `(excluded.event_at = order_disputes.event_at AND ${rank('excluded.status')} >= ${rank('order_disputes.status')}))`;

const gated = (col: string, keepExistingWhenNull = false) =>
  `${col} = CASE WHEN ${NEWER} THEN ${
    keepExistingWhenNull ? `COALESCE(excluded.${col}, order_disputes.${col})` : `excluded.${col}`
  } ELSE order_disputes.${col} END`;

/**
 * Insert or advance a dispute — ONE statement. The order is resolved inside it
 * by the stored payment id; an unresolved dispute keeps `order_id` NULL and is
 * linked later. Returns the row as it stands afterwards.
 *
 * Throws on a write failure: the caller must 5xx so the provider retries,
 * because nothing else records the event.
 */
export async function upsertDispute(
  db: D1Database,
  input: DisputeSyncInput,
): Promise<OrderDispute> {
  const fundsAt = input.fundsWithdrawn === null ? 0 : input.eventAt;
  const row = await db
    .prepare(
      `INSERT INTO order_disputes (
         provider, provider_dispute_id, order_id, provider_payment_id, provider_charge_id,
         status, reason, amount_cents, currency, evidence_due_by,
         funds_withdrawn, funds_event_at, event_at, last_event_id, last_event_type,
         created_at, updated_at
       )
       VALUES (?, ?, (SELECT id FROM orders WHERE provider_payment_id = ? AND ? IS NOT NULL),
               ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT (provider, provider_dispute_id) DO UPDATE SET
         order_id = COALESCE(order_disputes.order_id, excluded.order_id),
         provider_payment_id = COALESCE(order_disputes.provider_payment_id, excluded.provider_payment_id),
         provider_charge_id = COALESCE(order_disputes.provider_charge_id, excluded.provider_charge_id),
         ${gated('status')},
         ${gated('reason', true)},
         ${gated('amount_cents', true)},
         ${gated('currency', true)},
         ${gated('evidence_due_by', true)},
         ${gated('last_event_id')},
         ${gated('last_event_type')},
         funds_withdrawn = CASE
           WHEN excluded.funds_event_at > 0 AND excluded.funds_event_at >= order_disputes.funds_event_at
           THEN excluded.funds_withdrawn ELSE order_disputes.funds_withdrawn END,
         funds_event_at = MAX(order_disputes.funds_event_at, excluded.funds_event_at),
         event_at = MAX(order_disputes.event_at, excluded.event_at),
         updated_at = datetime('now')
       RETURNING *`,
    )
    .bind(
      input.provider,
      input.providerDisputeId,
      input.providerPaymentId,
      input.providerPaymentId,
      input.providerPaymentId,
      input.providerChargeId ?? null,
      input.status,
      input.reason,
      input.amountCents,
      input.currency,
      input.evidenceDueBy,
      input.fundsWithdrawn ? 1 : 0,
      fundsAt,
      input.eventAt,
      input.eventId,
      input.eventType,
    )
    .first<OrderDispute>();
  if (!row) throw new Error('order_disputes upsert returned no row');
  return row;
}

/** Link a previously unresolved dispute to an order. Never overwrites an existing link. */
export async function linkDisputeToOrder(
  db: D1Database,
  disputeId: number,
  orderId: number,
): Promise<void> {
  await db
    .prepare('UPDATE order_disputes SET order_id = ? WHERE id = ? AND order_id IS NULL')
    .bind(orderId, disputeId)
    .run();
}

export async function setDisputeReconciled(
  db: D1Database,
  disputeId: number,
  cents: number,
): Promise<void> {
  await db
    .prepare('UPDATE order_disputes SET reconciled_cents = MAX(reconciled_cents, ?) WHERE id = ?')
    .bind(cents, disputeId)
    .run();
}

/**
 * Claim the one-time "dispute opened" owner notification. Returns true for
 * exactly one caller; a failed send releases it so a later event retries.
 */
export async function claimDisputeNotification(db: D1Database, disputeId: number): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE order_disputes SET notified_at = datetime('now')
        WHERE id = ? AND notified_at IS NULL AND status = 'open' RETURNING id`,
    )
    .bind(disputeId)
    .first<{ id: number }>();
  return !!r;
}

export async function releaseDisputeNotification(db: D1Database, disputeId: number): Promise<void> {
  await db.prepare('UPDATE order_disputes SET notified_at = NULL WHERE id = ?').bind(disputeId).run();
}

export async function listDisputesForOrder(db: D1Database, orderId: number): Promise<OrderDispute[]> {
  const { results } = await db
    .prepare('SELECT * FROM order_disputes WHERE order_id = ? ORDER BY created_at DESC, id DESC')
    .bind(orderId)
    .all<OrderDispute>();
  return results ?? [];
}

/** Disputes we received but could not tie to an order. */
export async function countUnmatchedDisputes(db: D1Database): Promise<number> {
  const r = await db
    .prepare('SELECT COUNT(*) AS n FROM order_disputes WHERE order_id IS NULL')
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** Per-order dispute summary for the list: open count and any lost. */
export async function disputeBadges(
  db: D1Database,
  orderIds: number[],
): Promise<Map<number, 'open' | 'lost' | 'won' | 'closed'>> {
  const out = new Map<number, 'open' | 'lost' | 'won' | 'closed'>();
  if (orderIds.length === 0) return out;
  const { results } = await db
    .prepare(
      `SELECT order_id, status FROM order_disputes
        WHERE order_id IN (${orderIds.map(() => '?').join(',')})`,
    )
    .bind(...orderIds)
    .all<{ order_id: number; status: 'open' | 'lost' | 'won' | 'closed' }>();
  const weight = { open: 3, lost: 2, closed: 1, won: 0 } as const;
  for (const r of results ?? []) {
    const cur = out.get(r.order_id);
    if (!cur || weight[r.status] > weight[cur]) out.set(r.order_id, r.status);
  }
  return out;
}
