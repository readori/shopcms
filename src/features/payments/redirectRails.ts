import type { CreateCheckoutParams } from './provider';
import type { NewPendingPayment } from './lightning/pending';
import { stripLocalePrefix, localePrefix } from '../i18n/locales';

/**
 * Shared plumbing for the redirect-style rails (PayPal, Alipay, WeChat Pay): what
 * the buyer owes, the pending row that remembers it, and locale-aware URLs.
 * Pure — types and functions only.
 */
export interface CheckoutTotals {
  currency: string;
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  publicId: string;
  origin: string;
}

/** The server-side amount, from the provider-neutral params (never from the buyer). */
export function checkoutTotals(params: CreateCheckoutParams): CheckoutTotals {
  const currency = (params.lineItems[0]?.currency ?? 'usd').toUpperCase();
  const subtotalCents = params.lineItems.reduce((s, l) => s + l.amountCents * l.quantity, 0);
  const shippingCents = params.selectedShipping?.amountCents ?? 0;
  return {
    currency,
    subtotalCents,
    shippingCents,
    totalCents: subtotalCents + shippingCents,
    publicId: params.metadata?.public_id ?? crypto.randomUUID(),
    origin: new URL(params.successUrl).origin,
  };
}

/** `/zh` when the buyer started in Chinese (read from the success URL), else ''. */
export function localePrefixOf(successUrl: string): string {
  return localePrefix(stripLocalePrefix(new URL(successUrl).pathname).locale);
}

/** The guest pay page for this checkout, in the buyer's language. */
export function payPageUrl(params: CreateCheckoutParams, publicId: string): string {
  const origin = new URL(params.successUrl).origin;
  return `${origin}${localePrefixOf(params.successUrl)}/pay/${params.accessToken ?? publicId}`;
}

export function pendingFromParams(
  params: CreateCheckoutParams,
  t: CheckoutTotals,
  extra: {
    paymentHash: string;
    backend: string;
    expiresAt: string;
    payUrl?: string | null;
  },
): NewPendingPayment {
  return {
    publicId: t.publicId,
    paymentHash: extra.paymentHash,
    backend: extra.backend,
    bolt11: null,
    amountSat: null,
    amountTotalCents: t.totalCents,
    currency: t.currency,
    email: params.selectedShipping?.email ?? null,
    itemsJson: params.orderItemsJson ?? null,
    shippingCents: t.shippingCents,
    shippingLabel: params.selectedShipping?.label ?? null,
    shippingWeightGrams: params.selectedShipping?.weightGrams ?? null,
    deliveryMethod: params.selectedShipping?.deliveryMethod ?? null,
    shipAddressJson: params.selectedShipping ? JSON.stringify(params.selectedShipping.address) : null,
    reservationId: params.metadata?.reservation_id ?? null,
    expiresAt: extra.expiresAt,
    payUrl: extra.payUrl ?? null,
  };
}

export const expiryIso = (ttlSeconds: number): string =>
  new Date(Date.now() + ttlSeconds * 1000).toISOString();

/** Short, non-identifying order label for provider "subject/description" fields. */
export function orderLabel(storeName: string, publicId: string): string {
  return `${storeName} - ${publicId.replace(/^ord_/, '').slice(0, 8)}`;
}
