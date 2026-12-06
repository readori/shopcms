import type { D1Database } from '@cloudflare/workers-types';
import type { PaidOrderInput, OrderItemInput, ShippingAddress } from '../../orders/db';

/**
 * Pending Lightning payments — the in-flight state between minting a BOLT11
 * invoice and the customer paying it. NOT an order until settled (see
 * migrations/0014). Used only by the self-rendered backends (phoenixd / LNbits);
 * OpenNode also uses it because its webhook cannot echo application state.
 */
export interface PendingPayment {
  id: number;
  public_id: string;
  payment_hash: string;
  backend: string;
  bolt11: string | null; // null for hosted (opennode) — no invoice to render
  amount_sat: number | null;
  amount_total_cents: number;
  currency: string;
  email: string | null;
  items: string | null; // JSON: [{ id, q, n, p }]
  shipping_cents: number;
  /** Which service was chosen, and what the shipment weighed when it was priced.
   *  Under weight bands the amount alone no longer explains itself. */
  shipping_label: string | null;
  shipping_weight_grams: number | null;
  delivery_method: string | null; // 'pickup' | 'shipping' | NULL (legacy/none)
  ship_address: string | null; // JSON (ShippingAddress) or null
  /** WeChat Pay Native code_url to render as a QR on /pay (null for other rails). */
  pay_url: string | null;
  /** Explicit link for post-0021 rows; null preserves legacy settlement. */
  reservation_id: string | null;
  status: string; // 'pending' | 'settled' | 'expired'
  expires_at: string | null;
  created_at: string;
  /** Last provider query made on a page load (ISO), for throttling. Null = never. */
  last_checked_at?: string | null;
  /** PayPal captures declined so far; feeds the capture's idempotency key. */
  capture_attempts?: number;
}

export interface NewPendingPayment {
  publicId: string;
  paymentHash: string;
  backend: string;
  bolt11: string | null;
  amountSat: number | null;
  amountTotalCents: number;
  currency: string;
  email: string | null;
  /** Pre-serialized JSON cart snapshot persisted server-side. */
  itemsJson: string | null;
  shippingCents?: number;
  shippingLabel?: string | null;
  shippingWeightGrams?: number | null;
  deliveryMethod?: 'pickup' | 'shipping' | null;
  /** Pre-serialized JSON ShippingAddress, or null. */
  shipAddressJson?: string | null;
  /** Inventory hold created with this payment; absent for legacy rows. */
  reservationId?: string | null;
  expiresAt: string | null;
  /** Where the buyer pays (WeChat Native code_url); null for other rails. */
  payUrl?: string | null;
}

export async function createPendingPayment(db: D1Database, p: NewPendingPayment): Promise<void> {
  await db
    .prepare(
      `INSERT INTO pending_payments
         (public_id, payment_hash, backend, bolt11, amount_sat, amount_total_cents, currency, email, items, shipping_cents, shipping_label, shipping_weight_grams, delivery_method, ship_address, expires_at, reservation_id, pay_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      p.publicId,
      p.paymentHash,
      p.backend,
      p.bolt11,
      p.amountSat,
      p.amountTotalCents,
      p.currency,
      p.email,
      p.itemsJson,
      p.shippingCents ?? 0,
      p.shippingLabel ?? null,
      p.shippingWeightGrams ?? null,
      p.deliveryMethod ?? null,
      p.shipAddressJson ?? null,
      p.expiresAt,
      p.reservationId ?? null,
      p.payUrl ?? null,
    )
    .run();
}

export async function getPendingByPublicId(
  db: D1Database,
  publicId: string,
): Promise<PendingPayment | null> {
  return db
    .prepare('SELECT * FROM pending_payments WHERE public_id = ?')
    .bind(publicId)
    .first<PendingPayment>();
}

export async function getPendingByHash(
  db: D1Database,
  paymentHash: string,
): Promise<PendingPayment | null> {
  return db
    .prepare('SELECT * FROM pending_payments WHERE payment_hash = ?')
    .bind(paymentHash)
    .first<PendingPayment>();
}

/** Flip a pending row to 'settled' (idempotent — recordPaidOrder is the real guard). */
export async function markPendingSettled(db: D1Database, paymentHash: string): Promise<void> {
  await db
    .prepare(`UPDATE pending_payments SET status = 'settled' WHERE payment_hash = ?`)
    .bind(paymentHash)
    .run();
}

/** True once the hold is over: marked expired, or `expires_at` has passed. */
export function pendingExpired(
  p: Pick<PendingPayment, 'status' | 'expires_at'>,
  now = Date.now(),
): boolean {
  return p.status === 'expired' || (p.expires_at != null && Date.parse(p.expires_at) <= now);
}

/**
 * Claim the right to query the provider for this row: true when nobody asked in
 * the last `minIntervalMs` (and records that we are). One conditional UPDATE, so
 * concurrent page polls cannot both pass.
 */
export async function claimProviderCheck(
  db: D1Database,
  paymentHash: string,
  minIntervalMs: number,
  now = Date.now(),
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE pending_payments SET last_checked_at = ?
        WHERE payment_hash = ? AND status = 'pending'
          AND (last_checked_at IS NULL OR last_checked_at <= ?)`,
    )
    .bind(new Date(now).toISOString(), paymentHash, new Date(now - minIntervalMs).toISOString())
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/** A PayPal capture was declined: the next capture gets a fresh idempotency key. */
export async function bumpCaptureAttempts(db: D1Database, paymentHash: string): Promise<void> {
  await db
    .prepare(`UPDATE pending_payments SET capture_attempts = capture_attempts + 1 WHERE payment_hash = ?`)
    .bind(paymentHash)
    .run();
}

/**
 * Build a PaidOrderInput from a settled pending row (pure). The cart snapshot was
 * stored as the compact checkout snapshot shape: [{ id, q, n, p }].
 * Lives here (not in a provider) so it stays free of `cloudflare:workers` imports
 * and is unit-testable. Shared by the Lightning and OpenNode providers.
 */
export function pendingToPaidOrder(p: PendingPayment): PaidOrderInput {
  let items: OrderItemInput[] = [];
  if (p.items) {
    try {
      const raw = JSON.parse(p.items) as {
        id: number;
        q: number;
        n: string;
        p: number;
        v?: number | null;
      }[];
      items = raw.map((r) => ({
        productId: r.id,
        variantId: r.v ?? null,
        name: r.n,
        priceCents: r.p,
        quantity: r.q,
      }));
    } catch {
      items = [];
    }
  }
  let shippingAddress: ShippingAddress | null = null;
  if (p.ship_address) {
    try {
      shippingAddress = JSON.parse(p.ship_address) as ShippingAddress;
    } catch {
      shippingAddress = null;
    }
  }
  return {
    providerSessionId: p.payment_hash,
    publicId: p.public_id,
    reservationId: p.reservation_id ?? undefined,
    email: p.email,
    amountTotalCents: p.amount_total_cents,
    shippingCents: p.shipping_cents,
    shippingLabel: p.shipping_label,
    shippingWeightGrams: p.shipping_weight_grams,
    deliveryMethod: p.delivery_method === 'pickup' ? 'pickup' : p.delivery_method === 'shipping' ? 'shipping' : null,
    shippingAddress,
    currency: p.currency,
    items,
    // Settle this pending row inside the order batch — no separate round trip.
    settlePaymentHash: p.payment_hash,
  };
}
