import { describe, expect, it } from 'vitest';
import { createPayPalProvider } from './paypal';
import { createPayPalClient } from './paypal/client';
import { fakePendingDb, json, stubFetch, type RecordedCall } from './testDb';

// Webhook -> verify -> re-query -> normalised refund/dispute, with a stubbed PayPal.

let n = 0;
const headers = new Headers({
  'paypal-auth-algo': 'SHA256withRSA',
  'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT',
  'paypal-transmission-id': 'tid',
  'paypal-transmission-sig': 'sig',
  'paypal-transmission-time': '2026-12-06T00:00:00Z',
});

interface Api {
  verify?: string;
  order?: unknown;
  orderStatus?: number;
  capture?: unknown;
  dispute?: unknown;
  disputeStatus?: number;
}

function setup(api: Api) {
  const calls = stubFetch((c: RecordedCall) => {
    if (c.url.endsWith('/v1/oauth2/token')) return json({ access_token: 't', expires_in: 3600 });
    if (c.url.endsWith('/verify-webhook-signature')) return json({ verification_status: api.verify ?? 'SUCCESS' });
    if (c.url.includes('/v2/payments/captures/')) return json(api.capture ?? {});
    if (c.url.includes('/v2/checkout/orders/')) {
      return api.orderStatus ? json({ name: 'x' }, api.orderStatus) : json(api.order ?? {});
    }
    if (c.url.includes('/v1/customer/disputes/')) {
      return api.disputeStatus ? json({ name: 'x' }, api.disputeStatus) : json(api.dispute ?? {});
    }
    return json({ error: 'unexpected' }, 500);
  });
  const client = createPayPalClient(
    { clientId: `cid-sync-${++n}`, clientSecret: 's', mode: 'sandbox' },
    calls.fetch,
  );
  const provider = createPayPalProvider(fakePendingDb().db, client, { webhookId: 'WH-1', brandName: 'S' });
  return { provider, calls: calls.calls };
}

const refundEvent = (type = 'PAYMENT.CAPTURE.REFUNDED', extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: 'WH-EVT-1',
    event_type: type,
    create_time: '2026-12-06T10:00:00Z',
    resource: {
      id: 'REF1',
      links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/v2/payments/captures/CAP1' }],
      ...extra,
    },
  });

const paidOrder = (refunds: unknown[]) => ({
  id: 'O1',
  status: 'COMPLETED',
  purchase_units: [
    {
      payments: {
        captures: [{ id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '50.00' } }],
        refunds,
      },
    },
  ],
});
const capDetail = { id: 'CAP1', supplementary_data: { related_ids: { order_id: 'O1' } } };

describe('PAYMENT.CAPTURE.REFUNDED', () => {
  it('returns the absolute cumulative total keyed by the capture id the order stores', async () => {
    const { provider, calls } = setup({
      capture: capDetail,
      order: paidOrder([
        { id: 'REF1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '10.00' } },
        { id: 'REF2', status: 'COMPLETED', amount: { currency_code: 'USD', value: '5.50' } },
        { id: 'REF3', status: 'PENDING', amount: { currency_code: 'USD', value: '20.00' } },
      ]),
    });
    const r = await provider.verifyWebhook(refundEvent(), headers);
    expect(r.refundSync).toEqual({
      eventId: 'WH-EVT-1',
      providerPaymentId: 'CAP1',
      providerChargeId: null,
      cumulativeRefundedCents: 1550,
      currency: 'usd',
    });
    expect(r.disputeSync).toBeUndefined();
    // verified BEFORE anything was re-queried
    const urls = calls.map((c) => c.url);
    expect(urls.findIndex((u) => u.endsWith('/verify-webhook-signature'))).toBeLessThan(
      urls.findIndex((u) => u.includes('/v2/checkout/orders/O1')),
    );
  });

  it('uses the order id carried by the event and skips the capture lookup', async () => {
    const { provider, calls } = setup({
      order: paidOrder([{ id: 'REF1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '1.00' } }]),
    });
    const r = await provider.verifyWebhook(
      refundEvent('PAYMENT.CAPTURE.REFUNDED', { supplementary_data: { related_ids: { order_id: 'O1' } } }),
      headers,
    );
    expect(r.refundSync?.cumulativeRefundedCents).toBe(100);
    expect(calls.some((c) => c.url.includes('/v2/payments/captures/'))).toBe(false);
  });

  it('a forged event never reaches PayPal beyond the signature check', async () => {
    const { provider, calls } = setup({ verify: 'FAILURE' });
    await expect(provider.verifyWebhook(refundEvent(), headers)).rejects.toThrow(/signature/);
    expect(calls.filter((c) => c.url.includes('/v2/'))).toHaveLength(0);
  });

  it('asks PayPal to redeliver when the refund list does not show the refund yet', async () => {
    const { provider } = setup({ capture: capDetail, order: paidOrder([]) });
    const r = await provider.verifyWebhook(refundEvent(), headers);
    expect(r.retry).toBe(true);
    expect(r.refundSync).toBeUndefined();
  });

  it('flags a currency mismatch without a sync (callbacks logs it as a mismatch)', async () => {
    const { provider } = setup({
      capture: capDetail,
      order: paidOrder([{ id: 'R', status: 'COMPLETED', amount: { currency_code: 'EUR', value: '1.00' } }]),
    });
    const r = await provider.verifyWebhook(refundEvent(), headers);
    expect(r.type).toBe('paypal.refund.mismatch');
    expect(r.refundSync).toBeUndefined();
    expect(r.retry).toBeUndefined();
  });

  it('retries on a transport failure, acks a capture PayPal does not know', async () => {
    const down = setup({ capture: capDetail, orderStatus: 500 });
    expect((await down.provider.verifyWebhook(refundEvent(), headers)).retry).toBe(true);
    const gone = setup({ capture: capDetail, orderStatus: 404 });
    const r = await gone.provider.verifyWebhook(refundEvent(), headers);
    expect(r.type).toBe('paypal.unknown');
    expect(r.retry).toBeUndefined();
  });

  it('findSessionIdForPayment maps a capture to its PayPal order id', async () => {
    const { provider } = setup({ capture: capDetail });
    expect(await provider.findSessionIdForPayment!('CAP1')).toBe('O1');
  });
});

describe('PAYMENT.CAPTURE.REVERSED', () => {
  it('is a full reversal (captured amount) and also a lost dispute with funds withdrawn', async () => {
    const { provider } = setup({ capture: capDetail, order: paidOrder([]) });
    const r = await provider.verifyWebhook(refundEvent('PAYMENT.CAPTURE.REVERSED'), headers);
    expect(r.refundSync).toMatchObject({ providerPaymentId: 'CAP1', cumulativeRefundedCents: 5000, currency: 'usd' });
    expect(r.disputeSync).toMatchObject({
      provider: 'paypal',
      providerDisputeId: 'reversal:CAP1',
      status: 'lost',
      fundsWithdrawn: true,
      amountCents: 5000,
      providerPaymentId: 'CAP1',
    });
  });
});

describe('CUSTOMER.DISPUTE.*', () => {
  const disputeEvent = (type: string) =>
    JSON.stringify({ id: 'WH-D1', event_type: type, create_time: '2026-12-06T10:00:00Z', resource: { dispute_id: 'PP-D-1', status: 'OPEN' } });
  const dispute = {
    dispute_id: 'PP-D-1',
    status: 'RESOLVED',
    dispute_outcome: { outcome_code: 'RESOLVED_BUYER_FAVOUR' },
    reason: 'UNAUTHORISED',
    update_time: '2026-12-07T10:00:00Z',
    dispute_amount: { currency_code: 'USD', value: '50.00' },
    disputed_transactions: [{ seller_transaction_id: 'CAP1' }],
  };

  it('re-queries the dispute and reports ITS status, not the webhook body’s', async () => {
    const { provider, calls } = setup({ dispute });
    const r = await provider.verifyWebhook(disputeEvent('CUSTOMER.DISPUTE.CREATED'), headers);
    expect(calls.some((c) => c.url.endsWith('/v1/customer/disputes/PP-D-1'))).toBe(true);
    expect(r.disputeSync).toMatchObject({
      providerDisputeId: 'PP-D-1',
      status: 'lost',
      fundsWithdrawn: true,
      amountCents: 5000,
      providerPaymentId: 'CAP1',
      eventId: 'WH-D1',
    });
  });

  it('rejects a forged dispute event before any lookup', async () => {
    const { provider, calls } = setup({ verify: 'FAILURE', dispute });
    await expect(provider.verifyWebhook(disputeEvent('CUSTOMER.DISPUTE.UPDATED'), headers)).rejects.toThrow();
    expect(calls.some((c) => c.url.includes('/v1/customer/disputes/'))).toBe(false);
  });

  it('retries when PayPal cannot be asked, acks an unknown dispute', async () => {
    const { provider } = setup({ disputeStatus: 503 });
    expect((await provider.verifyWebhook(disputeEvent('CUSTOMER.DISPUTE.RESOLVED'), headers)).retry).toBe(true);
    const gone = setup({ disputeStatus: 404 });
    const r = await gone.provider.verifyWebhook(disputeEvent('CUSTOMER.DISPUTE.RESOLVED'), headers);
    expect(r.type).toBe('paypal.unknown');
    expect(r.retry).toBeUndefined();
  });
});
