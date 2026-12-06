// Applying a verified dispute event: persist, then correlate, then reconcile.
//
// Same shape as refunds/sync.ts. The upsert IS the persistence step, so a
// dispute we cannot tie to an order is still kept (order_id NULL) and the
// provider is still answered 200; only a failure of the upsert itself throws,
// which the route turns into a 5xx so the provider redelivers.

import type { DisputeSyncInput } from '../payments/provider';
import {
  upsertDispute,
  linkDisputeToOrder,
  setDisputeReconciled,
  type OrderDispute,
} from './db.ts';
import { syncProviderRefund, openRefundReview, openReviewIfOverRefunded } from '../refunds/db.ts';

export type DisputeOutcome = {
  dispute: OrderDispute;
  /** The row was matched to an order (now or before). */
  matched: boolean;
  /** How much the order's refunded total advanced by because of this dispute. */
  reconciledDeltaCents: number;
  /** Set when a human has to look (currency mismatch, over-refund, reversed loss). */
  reviewReason: string | null;
};

type OrderRow = { id: number; currency: string; amount_total_cents: number };

export async function applyDisputeEvent(
  db: D1Database,
  input: DisputeSyncInput,
  opts: { findSessionIdForPayment?: (providerPaymentId: string) => Promise<string | null> } = {},
): Promise<DisputeOutcome> {
  // 1. Persist. Throws on failure (caller 5xx).
  let dispute = await upsertDispute(db, input);

  // 2. Correlate. The upsert already tried the stored payment id; for an order
  // settled before it was stored, ask the provider which session made the payment.
  if (dispute.order_id === null && dispute.provider_payment_id && opts.findSessionIdForPayment) {
    try {
      const sessionId = await opts.findSessionIdForPayment(dispute.provider_payment_id);
      if (sessionId) {
        await db
          .prepare(
            `UPDATE orders SET provider_payment_id = ?
              WHERE provider_session_id = ? AND provider_payment_id IS NULL`,
          )
          .bind(dispute.provider_payment_id, sessionId)
          .run();
        const found = await db
          .prepare('SELECT id FROM orders WHERE provider_payment_id = ?')
          .bind(dispute.provider_payment_id)
          .first<{ id: number }>();
        if (found) {
          await linkDisputeToOrder(db, dispute.id, found.id);
          dispute = { ...dispute, order_id: found.id };
        }
      }
    } catch (err) {
      // A provider outage must not lose the dispute; it is already stored.
      console.error('Dispute correlation lookup failed:', err);
    }
  }

  if (dispute.order_id === null) {
    return { dispute, matched: false, reconciledDeltaCents: 0, reviewReason: null };
  }

  const order = await db
    .prepare('SELECT id, currency, amount_total_cents FROM orders WHERE id = ?')
    .bind(dispute.order_id)
    .first<OrderRow>();
  if (!order) return { dispute, matched: false, reconciledDeltaCents: 0, reviewReason: null };

  // 3. Reconcile money. Only a LOST dispute whose funds were actually taken back
  // moves the order; a won one, or reinstated funds, leaves it untouched.
  if (dispute.status === 'lost' && dispute.funds_withdrawn === 1 && dispute.amount_cents) {
    if (
      dispute.currency &&
      order.currency &&
      dispute.currency.toLowerCase() !== order.currency.toLowerCase()
    ) {
      const reason = 'currency_mismatch';
      await openRefundReview(db, order.id, reason);
      return { dispute, matched: true, reconciledDeltaCents: 0, reviewReason: reason };
    }
    // Absolute and clamped: the taken-back amount becomes the provider total
    // only if it exceeds what is already refunded (MAX inside), so a refund the
    // merchant also issued is not counted a second time.
    const target = Math.min(dispute.amount_cents, order.amount_total_cents);
    let delta = 0;
    if (dispute.reconciled_cents < target) {
      const res = await syncProviderRefund(db, {
        orderId: order.id,
        cumulativeRefundedCents: target,
        provider: input.provider,
        idempotencyKey: `${input.provider}:dispute:${input.providerDisputeId}`,
        providerEventId: null,
        reason: 'Funds taken back by a lost dispute',
      });
      if (res.ok && res.advanced) delta = res.deltaCents;
      await setDisputeReconciled(db, dispute.id, target);
    }
    const conflict = await openReviewIfOverRefunded(db, order.id);
    return { dispute, matched: true, reconciledDeltaCents: delta, reviewReason: conflict };
  }

  // Funds came back after we had already counted the loss: the refunded total is
  // now overstated, but it is provider-authoritative and never lowered
  // automatically. Flag it for a human.
  if (dispute.funds_withdrawn === 0 && dispute.reconciled_cents > 0 && dispute.status !== 'lost') {
    const reason = 'dispute_funds_reinstated';
    await openRefundReview(db, order.id, reason);
    return { dispute, matched: true, reconciledDeltaCents: 0, reviewReason: reason };
  }

  return { dispute, matched: true, reconciledDeltaCents: 0, reviewReason: null };
}

/** Whether the owner should hear about this event: a dispute that is open and not yet announced. */
export function isNewOpenDispute(d: OrderDispute): boolean {
  return d.status === 'open' && d.notified_at === null;
}
