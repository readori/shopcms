import { amountMatches, minorToDecimalString } from '../money';

/**
 * PayPal Orders v2 — pure request building and response interpretation.
 * No network, no runtime bindings.
 */

export type PayPalMode = 'sandbox' | 'live';

export const PAYPAL_BASES: Record<PayPalMode, string> = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  live: 'https://api-m.paypal.com',
};

export interface CreateOrderInput {
  publicId: string;
  currency: string;
  totalMinor: number;
  description: string;
  brandName: string;
  returnUrl: string;
  cancelUrl: string;
}

/**
 * `POST /v2/checkout/orders` body. The shipping address is collected in-app and
 * stored on the order, so PayPal is told NOT to ask for one (`NO_SHIPPING`).
 * `custom_id` / `invoice_id` / `reference_id` all carry our public id so a webhook
 * or a captured order can be tied back to the pending row.
 */
export function buildCreateOrderBody(i: CreateOrderInput): Record<string, unknown> {
  return {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: i.publicId,
        custom_id: i.publicId,
        invoice_id: i.publicId,
        description: i.description.slice(0, 120),
        amount: {
          currency_code: i.currency.toUpperCase(),
          value: minorToDecimalString(i.totalMinor, i.currency),
        },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: i.brandName.slice(0, 120),
          landing_page: 'LOGIN',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'PAY_NOW',
          return_url: i.returnUrl,
          cancel_url: i.cancelUrl,
        },
      },
    },
  };
}

interface PayPalLink {
  rel?: string;
  href?: string;
}
interface PayPalCapture {
  id?: string;
  status?: string;
  amount?: { currency_code?: string; value?: string };
  custom_id?: string;
  invoice_id?: string;
}
export interface PayPalOrder {
  id?: string;
  status?: string;
  links?: PayPalLink[];
  payer?: { email_address?: string };
  purchase_units?: Array<{
    reference_id?: string;
    custom_id?: string;
    invoice_id?: string;
    amount?: { currency_code?: string; value?: string };
    payments?: { captures?: PayPalCapture[] };
  }>;
}

/** Hosts PayPal sends buyers to for approval (live, sandbox). */
const APPROVAL_HOSTS = new Set(['www.paypal.com', 'www.sandbox.paypal.com']);

/** True for an https URL on PayPal's own approval hosts, with no embedded credentials. */
export function isPayPalApprovalUrl(href: unknown): href is string {
  if (typeof href !== 'string') return false;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' && APPROVAL_HOSTS.has(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/**
 * The buyer-approval URL (`payer-action` for the current API, `approve` for legacy).
 * Fail closed: the buyer is redirected here, so a link off PayPal's hosts is dropped.
 */
export function approvalUrl(order: PayPalOrder): string | null {
  const link =
    order.links?.find((l) => l.rel === 'payer-action') ??
    order.links?.find((l) => l.rel === 'approve');
  return isPayPalApprovalUrl(link?.href) ? link!.href! : null;
}

/**
 * 422 issues on capture that mean "this attempt was declined; the buyer can try
 * again" (approve again / another funding source) rather than "something broke".
 */
export const CAPTURE_DECLINE_ISSUES: ReadonlySet<string> = new Set([
  'INSTRUMENT_DECLINED',
  'TRANSACTION_REFUSED',
  'PAYER_ACTION_REQUIRED',
  'PAYER_CANNOT_PAY',
  'TRANSACTION_LIMIT_EXCEEDED',
]);

export type OrderVerdict =
  | { status: 'paid'; captureId: string; payerEmail: string | null }
  | { status: 'needs_capture' }
  | { status: 'unpaid' }
  | { status: 'mismatch' };

/**
 * What a PayPal order means for the payment we expect. A payment counts only when
 * the order is COMPLETED, the capture itself is COMPLETED (not PENDING/DECLINED),
 * it is OUR order (public id) and the captured amount + currency equal the pending
 * row's. Anything else mismatching is refused outright.
 */
export function evaluateOrder(
  order: PayPalOrder,
  expected: { publicId: string; totalMinor: number; currency: string },
): OrderVerdict {
  const unit = order.purchase_units?.[0];
  if (!unit) return { status: 'unpaid' };
  const ours = unit.custom_id === expected.publicId || unit.reference_id === expected.publicId;
  if (!ours) return { status: 'mismatch' };
  // A capture reply omits the unit-level `amount` (the capture carries its own,
  // checked below); a GET of an unfinished order always has it. Present → must match.
  if (
    unit.amount &&
    !amountMatches(expected.totalMinor, expected.currency, unit.amount.value, unit.amount.currency_code)
  ) {
    return { status: 'mismatch' };
  }
  if (order.status === 'APPROVED') return { status: 'needs_capture' };
  if (order.status !== 'COMPLETED') return { status: 'unpaid' };

  const capture = unit.payments?.captures?.find((c) => c.status === 'COMPLETED');
  if (!capture?.id) return { status: 'unpaid' };
  if (
    !amountMatches(
      expected.totalMinor,
      expected.currency,
      capture.amount?.value,
      capture.amount?.currency_code,
    )
  ) {
    return { status: 'mismatch' };
  }
  return { status: 'paid', captureId: capture.id, payerEmail: order.payer?.email_address ?? null };
}

export interface WebhookHeaders {
  authAlgo: string | null;
  certUrl: string | null;
  transmissionId: string | null;
  transmissionSig: string | null;
  transmissionTime: string | null;
}

export function readWebhookHeaders(headers: Headers): WebhookHeaders {
  return {
    authAlgo: headers.get('paypal-auth-algo'),
    certUrl: headers.get('paypal-cert-url'),
    transmissionId: headers.get('paypal-transmission-id'),
    transmissionSig: headers.get('paypal-transmission-sig'),
    transmissionTime: headers.get('paypal-transmission-time'),
  };
}

/**
 * Body for `POST /v1/notifications/verify-webhook-signature`. The raw event text
 * is spliced in verbatim: PayPal's signature covers the exact bytes, so
 * re-serializing a parsed object could change them.
 */
export function buildVerifyWebhookBody(
  rawEvent: string,
  webhookId: string,
  h: WebhookHeaders,
): string | null {
  if (!h.authAlgo || !h.certUrl || !h.transmissionId || !h.transmissionSig || !h.transmissionTime) {
    return null;
  }
  // The cert URL is fetched by PayPal, not by us, but refuse anything that is not PayPal's.
  let host: string;
  try {
    host = new URL(h.certUrl).hostname;
  } catch {
    return null;
  }
  if (!/(^|\.)paypal\.com$/.test(host)) return null;
  return (
    `{"auth_algo":${JSON.stringify(h.authAlgo)},"cert_url":${JSON.stringify(h.certUrl)},` +
    `"transmission_id":${JSON.stringify(h.transmissionId)},` +
    `"transmission_sig":${JSON.stringify(h.transmissionSig)},` +
    `"transmission_time":${JSON.stringify(h.transmissionTime)},` +
    `"webhook_id":${JSON.stringify(webhookId)},"webhook_event":${rawEvent}}`
  );
}

export interface PayPalEvent {
  id?: string;
  event_type?: string;
  resource?: {
    id?: string;
    custom_id?: string;
    supplementary_data?: { related_ids?: { order_id?: string } };
  };
}

export function parseEvent(raw: string): PayPalEvent | null {
  try {
    const v = JSON.parse(raw) as PayPalEvent;
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Events that mean "this order may now be capturable / captured" and warrant a re-query. */
export const ACTIONABLE_EVENTS = new Set(['PAYMENT.CAPTURE.COMPLETED', 'CHECKOUT.ORDER.APPROVED']);

/**
 * The PayPal ORDER id an event concerns. For CHECKOUT.ORDER.APPROVED the resource
 * is the order itself; for PAYMENT.CAPTURE.COMPLETED it is the capture and the
 * order id rides in `supplementary_data.related_ids`.
 */
export function eventOrderId(event: PayPalEvent): string | null {
  if (event.event_type === 'CHECKOUT.ORDER.APPROVED') return event.resource?.id ?? null;
  return event.resource?.supplementary_data?.related_ids?.order_id ?? null;
}
