import type { D1Database } from '@cloudflare/workers-types';
import type {
  PaymentProvider,
  CreateCheckoutParams,
  CheckoutResult,
  WebhookResult,
} from './provider';
import { PAYPAL_CHECKOUT_TTL_SECONDS } from './provider';
import {
  bumpCaptureAttempts,
  createPendingPayment,
  getPendingByHash,
  pendingExpired,
  pendingToPaidOrder,
} from './lightning/pending';
import {
  ACTIONABLE_EVENTS,
  CAPTURE_DECLINE_ISSUES,
  approvalUrl,
  buildCreateOrderBody,
  buildVerifyWebhookBody,
  evaluateOrder,
  eventOrderId,
  parseEvent,
  readWebhookHeaders,
} from './paypal/api';
import { PayPalHttpError, type PayPalClient } from './paypal/client';
import {
  checkoutTotals,
  expiryIso,
  localePrefixOf,
  orderLabel,
  pendingFromParams,
} from './redirectRails';

/**
 * PayPal (Orders v2) adapter. Flow: create order → pending row → buyer approves on
 * PayPal → return route captures → order recorded only once the capture is
 * COMPLETED and its amount/currency match the pending row. The webhook is a second
 * way into the SAME `confirmPayment`, so the two paths cannot disagree.
 */
export function createPayPalProvider(
  db: D1Database,
  client: PayPalClient,
  opts: { webhookId: string | null; brandName: string },
): PaymentProvider {
  async function confirmPayment(orderId: string): Promise<WebhookResult> {
    const pending = await getPendingByHash(db, orderId);
    if (!pending || pending.backend !== 'paypal') return { type: 'paypal.unknown' };
    const expected = {
      publicId: pending.public_id,
      totalMinor: pending.amount_total_cents,
      currency: pending.currency,
    };

    let order = await client.getOrder(orderId);
    let verdict = evaluateOrder(order, expected);
    if (verdict.status === 'needs_capture') {
      // Never take money after the hold is over: the stock reservation has lapsed (or is
      // about to), and the buyer was told the window closed. The PayPal order is simply
      // left to lapse — nothing was charged. (An order ALREADY captured is still
      // recorded below: that money moved, so the sale must exist.)
      if (pendingExpired(pending)) return { type: 'paypal.expired' };
      try {
        // The request id makes a racing second capture (return page + webhook) return the
        // first one's result instead of failing or charging twice. After a DECLINE the
        // attempt counter changes it: PayPal may replay a stored decline for a reused id,
        // which would make "try another card" fail forever. TODO(sandbox): confirm whether
        // PayPal replays declines for a reused PayPal-Request-Id; the suffix is the safe default.
        const attempt = pending.capture_attempts ?? 0;
        order = await client.captureOrder(
          orderId,
          attempt > 0 ? `capture-${pending.public_id}-${attempt}` : `capture-${pending.public_id}`,
        );
      } catch (err) {
        if (err instanceof PayPalHttpError && err.status === 422) {
          if (err.issue && CAPTURE_DECLINE_ISSUES.has(err.issue)) {
            await bumpCaptureAttempts(db, orderId);
            return { type: 'paypal.declined' };
          }
          if (err.issue === 'ORDER_NOT_APPROVED') return { type: 'paypal.unpaid' };
        }
        throw err;
      }
      verdict = evaluateOrder(order, expected);
    }
    if (verdict.status === 'mismatch') {
      console.error(
        JSON.stringify({ event: 'payment_mismatch', rail: 'paypal', publicId: pending.public_id }),
      );
      return { type: 'paypal.mismatch' };
    }
    if (verdict.status !== 'paid') return { type: 'paypal.unpaid' };

    return {
      type: 'paypal.paid',
      settlePendingPaymentId: orderId,
      order: {
        ...pendingToPaidOrder(pending),
        providerPaymentId: verdict.captureId,
        // PayPal knows the payer's email even when no in-app step collected one.
        email: pending.email ?? verdict.payerEmail,
      },
    };
  }

  return {
    async createCheckout(params: CreateCheckoutParams): Promise<CheckoutResult> {
      const t = checkoutTotals(params);
      const prefix = localePrefixOf(params.successUrl);
      const g = params.accessToken ? `&g=${encodeURIComponent(params.accessToken)}` : '';
      const order = await client.createOrder(
        buildCreateOrderBody({
          publicId: t.publicId,
          currency: t.currency,
          totalMinor: t.totalCents,
          description: orderLabel(opts.brandName, t.publicId),
          brandName: opts.brandName,
          // PayPal appends `token=<order id>` (and PayerID) itself.
          returnUrl: `${t.origin}/api/payments/paypal/return?l=${prefix ? 'zh' : 'en'}${g}`,
          cancelUrl: params.cancelUrl,
        }),
        `create-${t.publicId}`,
      );
      const approve = approvalUrl(order);
      if (!order.id || !approve) throw new Error('PayPal: malformed order response');

      await createPendingPayment(
        db,
        pendingFromParams(params, t, {
          paymentHash: order.id,
          backend: 'paypal',
          expiresAt: expiryIso(PAYPAL_CHECKOUT_TTL_SECONDS),
          // Kept so a declined capture can send the buyer back to approve again.
          payUrl: approve,
        }),
      );
      return { url: approve };
    },

    async verifyWebhook(payload: string, headers: Headers): Promise<WebhookResult> {
      if (!opts.webhookId) throw new Error('PayPal webhook ID is not configured.');
      // Cheap local checks BEFORE spending a verify-webhook-signature API call (a rate-
      // limited, metered request): a forged or irrelevant post must not cost us quota.
      const event = parseEvent(payload);
      if (!event || typeof event.event_type !== 'string') {
        throw new Error('PayPal webhook body is not an event.');
      }
      if (!ACTIONABLE_EVENTS.has(event.event_type)) return { type: 'paypal.ignored' };
      const verifyBody = buildVerifyWebhookBody(payload, opts.webhookId, readWebhookHeaders(headers));
      if (!verifyBody || !(await client.verifyWebhookSignature(verifyBody))) {
        throw new Error('PayPal webhook signature is not valid.');
      }
      // Authentic, but still only a nudge: PayPal is asked again for the truth.
      const orderId = eventOrderId(event);
      if (!orderId) return { type: 'paypal.unknown' };
      let confirmed: WebhookResult;
      try {
        confirmed = await confirmPayment(orderId);
      } catch {
        // Authentic event, but we could not ask PayPal (or the capture failed in transit).
        return { type: 'paypal.retry', retry: true };
      }
      // Final answers: paid, mismatch (logged), unknown row, declined (the return route is
      // sending the buyer back to PayPal), expired (deliberately not captured).
      if (
        confirmed.order ||
        ['paypal.mismatch', 'paypal.unknown', 'paypal.declined', 'paypal.expired'].includes(confirmed.type)
      ) {
        return confirmed;
      }
      return { ...confirmed, retry: true };
    },

    confirmPayment,

    /** `providerSessionId` is the PayPal order id; its COMPLETED capture is what gets refunded. */
    async refund(providerSessionId: string): Promise<void> {
      const order = await client.getOrder(providerSessionId);
      const capture = order.purchase_units?.[0]?.payments?.captures?.find(
        (c) => c.status === 'COMPLETED',
      );
      if (!capture?.id) throw new Error('No completed PayPal capture found for this order');
      await client.refundCapture(capture.id, `refund-${capture.id}`);
    },
  };
}
