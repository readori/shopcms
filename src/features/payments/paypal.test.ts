import { describe, expect, it } from 'vitest';
import { createPayPalProvider } from './paypal';
import { createPayPalClient } from './paypal/client';
import { buildVerifyWebhookBody, evaluateOrder, approvalUrl } from './paypal/api';
import { fakePendingDb, json, stubFetch, type RecordedCall } from './testDb';
import type { CreateCheckoutParams } from './provider';

const ORDER_ID = '5O190127TN364715T';
let clientCounter = 0;

const params = (over: Partial<CreateCheckoutParams> = {}): CreateCheckoutParams => ({
  lineItems: [{ name: 'Mug', amountCents: 1500, currency: 'usd', quantity: 1 }],
  successUrl: 'https://shop.example/order/otk_abc',
  cancelUrl: 'https://shop.example/cart?canceled=1',
  metadata: { public_id: 'ord_abcdefghjk', reservation_id: 'ord_abcdefghjk' },
  accessToken: 'otk_abc',
  orderItemsJson: JSON.stringify([{ id: 1, q: 1, n: 'Mug', p: 1500 }]),
  selectedShipping: {
    label: 'Standard',
    amountCents: 499,
    weightGrams: 300,
    deliveryMethod: 'shipping',
    address: { name: 'A', line1: '1 St', line2: null, city: 'X', state: null, postal: '1', country: 'US' },
    email: null,
  },
  ...over,
});

/** Routes a stubbed PayPal API. `orderState` is what GET/capture report. */
function paypalApi(state: { status: string; amount?: string; currency?: string; custom?: string; verify?: string }) {
  const completed = () => ({
    id: ORDER_ID,
    status: 'COMPLETED',
    payer: { email_address: 'buyer@example.com' },
    purchase_units: [
      {
        reference_id: state.custom ?? 'ord_abcdefghjk',
        payments: {
          captures: [
            {
              id: 'CAP1',
              status: 'COMPLETED',
              amount: { currency_code: state.currency ?? 'USD', value: state.amount ?? '19.99' },
            },
          ],
        },
      },
    ],
  });
  const approved = () => ({
    id: ORDER_ID,
    status: state.status,
    purchase_units: [
      {
        reference_id: state.custom ?? 'ord_abcdefghjk',
        custom_id: state.custom ?? 'ord_abcdefghjk',
        amount: { currency_code: state.currency ?? 'USD', value: state.amount ?? '19.99' },
      },
    ],
  });
  return stubFetch((c: RecordedCall) => {
    if (c.url.endsWith('/v1/oauth2/token')) return json({ access_token: 'tok', expires_in: 3600 });
    if (c.url.endsWith('/v2/checkout/orders') && c.method === 'POST') {
      return json({
        id: ORDER_ID,
        status: 'PAYER_ACTION_REQUIRED',
        links: [{ rel: 'payer-action', href: `https://www.sandbox.paypal.com/checkoutnow?token=${ORDER_ID}` }],
      });
    }
    if (c.url.endsWith(`/v2/checkout/orders/${ORDER_ID}/capture`)) {
      state.status = 'COMPLETED';
      return json(completed());
    }
    if (c.url.endsWith(`/v2/checkout/orders/${ORDER_ID}`)) {
      return json(state.status === 'COMPLETED' ? completed() : approved());
    }
    if (c.url.endsWith('/verify-webhook-signature')) {
      return json({ verification_status: state.verify ?? 'SUCCESS' });
    }
    if (c.url.endsWith('/v2/payments/captures/CAP1/refund')) return json({ id: 'R1', status: 'COMPLETED' });
    return json({ error: 'unexpected' }, 500);
  });
}

function setup(state: Parameters<typeof paypalApi>[0]) {
  const api = paypalApi(state);
  const { db, rows } = fakePendingDb();
  const client = createPayPalClient(
    { clientId: `cid-${++clientCounter}`, clientSecret: 'secret', mode: 'sandbox' },
    api.fetch,
  );
  const provider = createPayPalProvider(db, client, { webhookId: 'WH-1', brandName: 'Test Shop' });
  return { api, rows, provider, client };
}

describe('PayPal createCheckout', () => {
  it('creates a CAPTURE order for the server-side total and records a pending row', async () => {
    const { api, rows, provider } = setup({ status: 'APPROVED' });
    const result = await provider.createCheckout(params());
    expect(result.url).toBe(`https://www.sandbox.paypal.com/checkoutnow?token=${ORDER_ID}`);

    const create = api.calls.find((c) => c.url.endsWith('/v2/checkout/orders'))!;
    expect(create.headers.authorization).toBe('Bearer tok');
    expect(create.headers['paypal-request-id']).toBe('create-ord_abcdefghjk');
    const body = JSON.parse(create.body);
    expect(body.intent).toBe('CAPTURE');
    // 1500 + 499 shipping, as a decimal string — never a float.
    expect(body.purchase_units[0].amount).toEqual({ currency_code: 'USD', value: '19.99' });
    expect(body.purchase_units[0].custom_id).toBe('ord_abcdefghjk');
    const ctx = body.payment_source.paypal.experience_context;
    expect(ctx.return_url).toBe('https://shop.example/api/payments/paypal/return?l=en&g=otk_abc');
    expect(ctx.cancel_url).toBe('https://shop.example/cart?canceled=1');
    expect(ctx.shipping_preference).toBe('NO_SHIPPING');

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      public_id: 'ord_abcdefghjk',
      payment_hash: ORDER_ID,
      backend: 'paypal',
      amount_total_cents: 1999,
      currency: 'USD',
    });
  });

  it('keeps a Chinese buyer in /zh on the way back', async () => {
    const { api, provider } = setup({ status: 'APPROVED' });
    await provider.createCheckout(params({ successUrl: 'https://shop.example/zh/order/otk_abc' }));
    const body = JSON.parse(api.calls.find((c) => c.url.endsWith('/v2/checkout/orders'))!.body);
    expect(body.payment_source.paypal.experience_context.return_url).toContain('l=zh');
  });
});

describe('PayPal confirmPayment', () => {
  it('captures an APPROVED order and returns the paid order with the capture id', async () => {
    const { api, provider } = setup({ status: 'APPROVED' });
    await provider.createCheckout(params());
    const result = await provider.confirmPayment!(ORDER_ID);
    expect(result.type).toBe('paypal.paid');
    expect(result.settlePendingPaymentId).toBe(ORDER_ID);
    expect(result.order).toMatchObject({
      providerSessionId: ORDER_ID,
      providerPaymentId: 'CAP1',
      publicId: 'ord_abcdefghjk',
      amountTotalCents: 1999,
      currency: 'USD',
      email: 'buyer@example.com',
    });
    const capture = api.calls.find((c) => c.url.endsWith('/capture'))!;
    expect(capture.headers['paypal-request-id']).toBe('capture-ord_abcdefghjk');
  });

  it('is idempotent: a second confirmation of a COMPLETED order does not capture again', async () => {
    const { api, provider } = setup({ status: 'APPROVED' });
    await provider.createCheckout(params());
    const first = await provider.confirmPayment!(ORDER_ID);
    const second = await provider.confirmPayment!(ORDER_ID);
    expect(second.order?.providerPaymentId).toBe(first.order?.providerPaymentId);
    expect(api.calls.filter((c) => c.url.endsWith('/capture'))).toHaveLength(1);
  });

  it('records nothing until the buyer has approved', async () => {
    const { api, provider } = setup({ status: 'PAYER_ACTION_REQUIRED' });
    await provider.createCheckout(params());
    const result = await provider.confirmPayment!(ORDER_ID);
    expect(result.type).toBe('paypal.unpaid');
    expect(result.order).toBeUndefined();
    expect(api.calls.some((c) => c.url.endsWith('/capture'))).toBe(false);
  });

  it('refuses an amount or currency that differs from the pending record', async () => {
    for (const bad of [{ amount: '1.00' }, { currency: 'EUR' }]) {
      const { provider } = setup({ status: 'APPROVED', ...bad });
      await provider.createCheckout(params());
      const result = await provider.confirmPayment!(ORDER_ID);
      expect(result.type).toBe('paypal.mismatch');
      expect(result.order).toBeUndefined();
    }
  });

  it('refuses an order that belongs to a different checkout', async () => {
    const { provider } = setup({ status: 'APPROVED', custom: 'ord_someoneelse' });
    await provider.createCheckout(params());
    expect((await provider.confirmPayment!(ORDER_ID)).type).toBe('paypal.mismatch');
  });

  it('ignores an order id with no pending row', async () => {
    const { provider } = setup({ status: 'APPROVED' });
    expect((await provider.confirmPayment!('UNKNOWNORDER1')).type).toBe('paypal.unknown');
  });
});

describe('PayPal webhook', () => {
  const headers = () =>
    new Headers({
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-1',
      'paypal-transmission-id': 'tid',
      'paypal-transmission-sig': 'sig',
      'paypal-transmission-time': '2026-01-01T00:00:00Z',
    });
  const event = (type: string) =>
    JSON.stringify({
      id: 'WH-EVT-1',
      event_type: type,
      resource: { id: 'CAP1', supplementary_data: { related_ids: { order_id: ORDER_ID } } },
    });

  it('verifies via PayPal, then re-queries before reporting a paid order', async () => {
    const { api, provider } = setup({ status: 'APPROVED' });
    await provider.createCheckout(params());
    const result = await provider.verifyWebhook(event('PAYMENT.CAPTURE.COMPLETED'), headers());
    expect(result.type).toBe('paypal.paid');
    const verify = api.calls.find((c) => c.url.endsWith('/verify-webhook-signature'))!;
    const sent = JSON.parse(verify.body);
    expect(sent.webhook_id).toBe('WH-1');
    expect(sent.webhook_event.event_type).toBe('PAYMENT.CAPTURE.COMPLETED');
    expect(sent.transmission_sig).toBe('sig');
    // The truth came from PayPal, not from the event body.
    expect(api.calls.some((c) => c.method === 'GET' && c.url.endsWith(`/orders/${ORDER_ID}`))).toBe(true);
  });

  it('rejects an event PayPal does not verify, and one without signature headers', async () => {
    const bad = setup({ status: 'APPROVED', verify: 'FAILURE' });
    await bad.provider.createCheckout(params());
    await expect(bad.provider.verifyWebhook(event('PAYMENT.CAPTURE.COMPLETED'), headers())).rejects.toThrow();
    // No capture was attempted for a forged event.
    expect(bad.api.calls.some((c) => c.url.endsWith('/capture'))).toBe(false);

    const ok = setup({ status: 'APPROVED' });
    await expect(ok.provider.verifyWebhook(event('PAYMENT.CAPTURE.COMPLETED'), new Headers())).rejects.toThrow();
  });

  it('fails closed when no webhook id is configured', async () => {
    const { db } = fakePendingDb();
    const api = paypalApi({ status: 'APPROVED' });
    const client = createPayPalClient({ clientId: `cid-${++clientCounter}`, clientSecret: 's', mode: 'sandbox' }, api.fetch);
    const provider = createPayPalProvider(db, client, { webhookId: null, brandName: 'S' });
    await expect(provider.verifyWebhook(event('PAYMENT.CAPTURE.COMPLETED'), headers())).rejects.toThrow();
    expect(api.calls).toHaveLength(0);
  });

  it('acknowledges unrelated event types without querying', async () => {
    const { api, provider } = setup({ status: 'APPROVED' });
    const result = await provider.verifyWebhook(event('BILLING.PLAN.CREATED'), headers());
    expect(result.type).toBe('paypal.ignored');
    expect(api.calls.some((c) => c.url.includes('/v2/checkout/orders'))).toBe(false);
  });
});

describe('PayPal refund', () => {
  it('refunds the completed capture of the order', async () => {
    const { api, provider } = setup({ status: 'COMPLETED' });
    await provider.refund!(ORDER_ID);
    const refund = api.calls.find((c) => c.url.endsWith('/v2/payments/captures/CAP1/refund'))!;
    expect(refund.method).toBe('POST');
    expect(refund.headers['paypal-request-id']).toBe('refund-CAP1');
  });
});

describe('PayPal client', () => {
  it('authenticates with Basic client credentials and reports a rejection', async () => {
    const ok = stubFetch((c) =>
      c.url === 'https://api-m.sandbox.paypal.com/v1/oauth2/token'
        ? json({ access_token: 't', expires_in: 100 })
        : json({}, 500),
    );
    await createPayPalClient({ clientId: 'id-x', clientSecret: 'sec-x', mode: 'sandbox' }, ok.fetch).testAuth();
    expect(ok.calls[0].headers.authorization).toBe(`Basic ${btoa('id-x:sec-x')}`);
    expect(ok.calls[0].body).toBe('grant_type=client_credentials');

    const denied = stubFetch(() => json({ error: 'invalid_client' }, 401));
    await expect(
      createPayPalClient({ clientId: 'id-y', clientSecret: 'bad', mode: 'live' }, denied.fetch).testAuth(),
    ).rejects.toMatchObject({ status: 401 });
    expect(denied.calls[0].url).toBe('https://api-m.paypal.com/v1/oauth2/token');
  });

  it('every request carries a timeout signal', async () => {
    let signal: AbortSignal | null | undefined;
    const spy = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return json({ access_token: 't', expires_in: 100 });
    }) as typeof fetch;
    await createPayPalClient({ clientId: 'id-z', clientSecret: 's', mode: 'sandbox' }, spy).testAuth();
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

describe('PayPal pure helpers', () => {
  it('finds the approval link and refuses non-https links', () => {
    expect(approvalUrl({ links: [{ rel: 'approve', href: 'https://x/y' }] })).toBe('https://x/y');
    expect(approvalUrl({ links: [{ rel: 'approve', href: 'http://x/y' }] })).toBeNull();
    expect(approvalUrl({})).toBeNull();
  });

  it('splices the raw event verbatim into the verify body and rejects foreign cert hosts', () => {
    const raw = '{"id":"E","event_type":"X",  "resource":{"a":1}}';
    const h = {
      authAlgo: 'SHA256withRSA',
      certUrl: 'https://api.paypal.com/v1/notifications/certs/C',
      transmissionId: 't',
      transmissionSig: 's',
      transmissionTime: 'now',
    };
    const body = buildVerifyWebhookBody(raw, 'WH', h)!;
    expect(body.endsWith(`"webhook_event":${raw}}`)).toBe(true);
    expect(JSON.parse(body).webhook_id).toBe('WH');
    expect(buildVerifyWebhookBody(raw, 'WH', { ...h, certUrl: 'https://evil.example/c' })).toBeNull();
    expect(buildVerifyWebhookBody(raw, 'WH', { ...h, transmissionSig: null })).toBeNull();
  });

  it('treats a PENDING capture as not paid', () => {
    const order = {
      status: 'COMPLETED',
      purchase_units: [
        {
          reference_id: 'p',
          payments: { captures: [{ id: 'C', status: 'PENDING', amount: { currency_code: 'USD', value: '1.00' } }] },
        },
      ],
    };
    expect(evaluateOrder(order, { publicId: 'p', totalMinor: 100, currency: 'USD' }).status).toBe('unpaid');
  });
});
