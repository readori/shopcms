// Pure normalisation of provider dispute payloads into DisputeSyncInput.
// No network, no bindings. The PayPal payload passed in is the RE-QUERIED
// dispute (GET /v1/customer/disputes/{id}), never the webhook body.

import type { DisputeStatus, DisputeSyncInput } from '../payments/provider';
import { decimalStringToMinor } from '../payments/money.ts';

// ---------------------------------------------------------------- Stripe

export interface StripeDisputeObject {
  id?: string;
  amount?: number;
  currency?: string;
  charge?: string | { id?: string } | null;
  payment_intent?: string | { id?: string } | null;
  reason?: string | null;
  status?: string;
  evidence_details?: { due_by?: number | null } | null;
}

export const STRIPE_DISPUTE_EVENTS: ReadonlySet<string> = new Set([
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
]);

/** won/lost are final; warning_closed is closed without a verdict; the rest are open. */
export function stripeDisputeStatus(status: string | undefined): DisputeStatus {
  if (status === 'won') return 'won';
  if (status === 'lost') return 'lost';
  if (status === 'warning_closed') return 'closed';
  return 'open';
}

const idOf = (v: string | { id?: string } | null | undefined): string | null =>
  typeof v === 'string' ? v : (v?.id ?? null);

export function stripeDisputeInput(event: {
  id: string;
  type: string;
  created: number;
  data: { object: StripeDisputeObject };
}): DisputeSyncInput | null {
  if (!STRIPE_DISPUTE_EVENTS.has(event.type)) return null;
  const d = event.data?.object;
  if (!d?.id) return null;
  const due = d.evidence_details?.due_by;
  return {
    provider: 'stripe',
    providerDisputeId: d.id,
    eventId: event.id,
    eventType: event.type,
    eventAt: Number.isFinite(event.created) ? Math.floor(event.created) : 0,
    status: stripeDisputeStatus(d.status),
    reason: d.reason ?? null,
    amountCents: typeof d.amount === 'number' ? d.amount : null,
    currency: d.currency ? d.currency.toLowerCase() : null,
    evidenceDueBy: typeof due === 'number' ? new Date(due * 1000).toISOString() : null,
    providerPaymentId: idOf(d.payment_intent),
    providerChargeId: idOf(d.charge),
    fundsWithdrawn:
      event.type === 'charge.dispute.funds_withdrawn'
        ? true
        : event.type === 'charge.dispute.funds_reinstated'
          ? false
          : null,
  };
}

// ---------------------------------------------------------------- PayPal

export const PAYPAL_DISPUTE_EVENTS: ReadonlySet<string> = new Set([
  'CUSTOMER.DISPUTE.CREATED',
  'CUSTOMER.DISPUTE.UPDATED',
  'CUSTOMER.DISPUTE.RESOLVED',
]);

export interface PayPalDispute {
  dispute_id?: string;
  status?: string;
  reason?: string;
  create_time?: string;
  update_time?: string;
  dispute_amount?: { currency_code?: string; value?: string };
  dispute_outcome?: { outcome_code?: string };
  seller_response_due_date?: string;
  disputed_transactions?: Array<{ seller_transaction_id?: string }>;
}

const toEpoch = (iso: string | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
};

/** RESOLVED splits by outcome; everything not resolved is still open. */
export function paypalDisputeStatus(d: PayPalDispute): DisputeStatus {
  if (d.status !== 'RESOLVED') return 'open';
  const outcome = d.dispute_outcome?.outcome_code;
  if (outcome === 'RESOLVED_SELLER_FAVOUR') return 'won';
  if (outcome === 'RESOLVED_BUYER_FAVOUR') return 'lost';
  return 'closed';
}

export function paypalDisputeInput(
  d: PayPalDispute,
  event: { id?: string; event_type?: string; create_time?: string },
): DisputeSyncInput | null {
  if (!d.dispute_id) return null;
  const status = paypalDisputeStatus(d);
  const currency = d.dispute_amount?.currency_code ?? null;
  const eventAt = toEpoch(d.update_time) ?? toEpoch(event.create_time) ?? toEpoch(d.create_time) ?? 0;
  return {
    provider: 'paypal',
    providerDisputeId: d.dispute_id,
    eventId: event.id ?? `${event.event_type ?? 'paypal.dispute'}:${d.dispute_id}`,
    eventType: event.event_type ?? 'paypal.dispute',
    eventAt,
    status,
    reason: d.reason ?? null,
    amountCents:
      currency && d.dispute_amount?.value !== undefined
        ? decimalStringToMinor(d.dispute_amount.value, currency)
        : null,
    currency: currency ? currency.toLowerCase() : null,
    evidenceDueBy: d.seller_response_due_date ?? null,
    providerPaymentId: d.disputed_transactions?.[0]?.seller_transaction_id ?? null,
    // A buyer-favour resolution takes the money back from the seller.
    fundsWithdrawn: status === 'lost' ? true : null,
  };
}

/**
 * PAYMENT.CAPTURE.REVERSED has no dispute id: it just says a capture was clawed
 * back. Recorded as a synthetic lost dispute keyed by the capture so the
 * reversal is visible and reconciles; a real CUSTOMER.DISPUTE row for the same
 * capture may sit beside it.
 */
export function paypalReversalDisputeInput(args: {
  eventId: string;
  eventAt: number;
  captureId: string;
  amountCents: number;
  currency: string;
}): DisputeSyncInput {
  return {
    provider: 'paypal',
    providerDisputeId: `reversal:${args.captureId}`,
    eventId: args.eventId,
    eventType: 'PAYMENT.CAPTURE.REVERSED',
    eventAt: args.eventAt,
    status: 'lost',
    reason: 'CAPTURE_REVERSED',
    amountCents: args.amountCents,
    currency: args.currency.toLowerCase(),
    evidenceDueBy: null,
    providerPaymentId: args.captureId,
    fundsWithdrawn: true,
  };
}
