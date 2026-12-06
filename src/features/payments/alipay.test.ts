import { beforeAll, describe, expect, it } from 'vitest';
import { createAlipayProvider } from './alipay';
import { createAlipayClient } from './alipay/client';
import { alipaySubject, signingString } from './alipay/sign';
import { generateTestKeyPair, referenceSign, referenceVerify, type TestKeyPair } from './crypto/testing';
import { fakePendingDb, stubFetch, type RecordedCall } from './testDb';
import type { CreateCheckoutParams } from './provider';

const APP_ID = '2021000000000000';
const TRADE = 'ord_abcdefghjk';
let merchant: TestKeyPair;
let alipay: TestKeyPair;
beforeAll(async () => {
  merchant = await generateTestKeyPair();
  alipay = await generateTestKeyPair();
});

const params = (over: Partial<CreateCheckoutParams> = {}): CreateCheckoutParams => ({
  lineItems: [{ name: 'Mug', amountCents: 1500, currency: 'cny', quantity: 2 }],
  successUrl: 'https://shop.example/order/otk_abc',
  cancelUrl: 'https://shop.example/cart?canceled=1',
  metadata: { public_id: TRADE, reservation_id: TRADE },
  accessToken: 'otk_abc',
  orderItemsJson: '[]',
  selectedShipping: {
    label: 'Standard',
    amountCents: 800,
    weightGrams: null,
    deliveryMethod: 'shipping',
    address: { name: 'A', line1: '1 St', line2: null, city: 'X', state: null, postal: '1', country: 'CN' },
    email: 'a@example.com',
  },
  ...over,
});

/** A gateway that signs its replies with the (test) Alipay key. */
function gateway(reply: (biz: Record<string, string>, method: string) => Record<string, unknown>) {
  return stubFetch(async (c: RecordedCall) => {
    const form = Object.fromEntries(new URLSearchParams(c.body));
    // The gateway checks OUR signature first, with the merchant's public key.
    const ok = await referenceVerify(merchant.publicKey, signingString(form), form.sign);
    if (!ok) return new Response('{"error_response":{"code":"40002","sub_code":"isv.invalid-signature"}}');
    const node = JSON.stringify(reply(JSON.parse(form.biz_content), form.method));
    const sign = await referenceSign(alipay.privateKey, node);
    return new Response(`{"${form.method.replace(/\./g, '_')}_response":${node},"sign":"${sign}"}`);
  });
}

const paidTrade = (over: Record<string, unknown> = {}) => ({
  code: '10000',
  msg: 'Success',
  trade_status: 'TRADE_SUCCESS',
  out_trade_no: TRADE,
  total_amount: '38.00', // 2 x 15.00 + 8.00 shipping
  trade_no: '2026010322001400000000000001',
  ...over,
});

function setup(reply: Parameters<typeof gateway>[0]) {
  const gw = gateway(reply);
  const { db, rows } = fakePendingDb();
  const client = createAlipayClient(
    { appId: APP_ID, privateKey: merchant.pkcs1Pem, publicKey: alipay.spkiPem, env: 'sandbox' },
    gw.fetch,
  );
  return { gw, rows, provider: createAlipayProvider(db, client, { appId: APP_ID, storeName: 'Test Shop' }) };
}

async function signedNotify(fields: Record<string, string>, signer?: CryptoKey): Promise<string> {
  const sign = await referenceSign(signer ?? alipay.privateKey, signingString(fields, { excludeSignType: true }));
  return new URLSearchParams({ ...fields, sign_type: 'RSA2', sign }).toString();
}
const notifyFields = (over: Record<string, string> = {}) => ({
  app_id: APP_ID,
  out_trade_no: TRADE,
  trade_status: 'TRADE_SUCCESS',
  total_amount: '38.00',
  ...over,
});

describe('Alipay createCheckout', () => {
  it('redirects desktop buyers to page.pay with a verifiable RSA2 signature', async () => {
    const { rows, provider } = setup(() => paidTrade());
    const { url } = await provider.createCheckout(params({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }));
    const u = new URL(url);
    expect(`${u.origin}${u.pathname}`).toBe('https://openapi-sandbox.dl.alipaydev.com/gateway.do');
    const q = Object.fromEntries(u.searchParams);
    expect(q.method).toBe('alipay.trade.page.pay');
    expect(q.app_id).toBe(APP_ID);
    expect(q.sign_type).toBe('RSA2');
    expect(q.notify_url).toBe('https://shop.example/api/webhook/alipay');
    expect(q.return_url).toBe('https://shop.example/order/otk_abc');
    const biz = JSON.parse(q.biz_content);
    expect(biz).toMatchObject({ out_trade_no: TRADE, total_amount: '38.00', product_code: 'FAST_INSTANT_TRADE_PAY' });
    expect(await referenceVerify(merchant.publicKey, signingString(q), q.sign)).toBe(true);

    expect(rows[0]).toMatchObject({ payment_hash: TRADE, backend: 'alipay', amount_total_cents: 3800, currency: 'CNY' });
  });

  it('uses wap.pay for mobile browsers', async () => {
    const { provider } = setup(() => paidTrade());
    const { url } = await provider.createCheckout(
      params({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148' }),
    );
    const q = Object.fromEntries(new URL(url).searchParams);
    expect(q.method).toBe('alipay.trade.wap.pay');
    expect(JSON.parse(q.biz_content).product_code).toBe('QUICK_WAP_WAY');
  });

  it('refuses a non-CNY order', async () => {
    const { provider, rows } = setup(() => paidTrade());
    await expect(
      provider.createCheckout(params({ lineItems: [{ name: 'M', amountCents: 100, currency: 'usd', quantity: 1 }] })),
    ).rejects.toThrow(/CNY/);
    expect(rows).toHaveLength(0);
  });
});

describe('Alipay notification', () => {
  it('verifies the signature and app id, then confirms with alipay.trade.query', async () => {
    const { gw, provider } = setup(() => paidTrade());
    await provider.createCheckout(params());
    const result = await provider.verifyWebhook(await signedNotify(notifyFields()), new Headers());
    expect(result.type).toBe('alipay.paid');
    expect(result.order).toMatchObject({
      providerSessionId: TRADE,
      providerPaymentId: '2026010322001400000000000001',
      amountTotalCents: 3800,
      currency: 'CNY',
    });
    const query = gw.calls.find((c) => c.body.includes('alipay.trade.query'));
    expect(query).toBeTruthy();
  });

  it('rejects a forged signature, a tampered body and another app id — without querying', async () => {
    const { gw, provider } = setup(() => paidTrade());
    await provider.createCheckout(params());
    const forged = await signedNotify(notifyFields(), merchant.privateKey);
    await expect(provider.verifyWebhook(forged, new Headers())).rejects.toThrow();

    const tampered = (await signedNotify(notifyFields())).replace('total_amount=38.00', 'total_amount=0.01');
    await expect(provider.verifyWebhook(tampered, new Headers())).rejects.toThrow();

    const otherApp = await signedNotify(notifyFields({ app_id: '2099999999999999' }));
    await expect(provider.verifyWebhook(otherApp, new Headers())).rejects.toThrow();

    await expect(provider.verifyWebhook('out_trade_no=x', new Headers())).rejects.toThrow();
    expect(gw.calls).toHaveLength(0);
  });

  it('does not trust the notification: the query decides (amount mismatch, unpaid)', async () => {
    const mismatch = setup(() => paidTrade({ total_amount: '0.01' }));
    await mismatch.provider.createCheckout(params());
    const r1 = await mismatch.provider.verifyWebhook(await signedNotify(notifyFields()), new Headers());
    expect(r1.type).toBe('alipay.mismatch');
    expect(r1.order).toBeUndefined();

    const unpaid = setup(() => paidTrade({ trade_status: 'WAIT_BUYER_PAY' }));
    await unpaid.provider.createCheckout(params());
    const r2 = await unpaid.provider.verifyWebhook(await signedNotify(notifyFields()), new Headers());
    expect(r2.type).toBe('alipay.unpaid');
  });

  it('acknowledges non-final statuses without a query and ignores unknown orders', async () => {
    const { gw, provider } = setup(() => paidTrade());
    await provider.createCheckout(params());
    const waiting = await signedNotify(notifyFields({ trade_status: 'WAIT_BUYER_PAY' }));
    expect((await provider.verifyWebhook(waiting, new Headers())).type).toBe('alipay.ignored');
    expect(gw.calls).toHaveLength(0);

    const unknown = await signedNotify(notifyFields({ out_trade_no: 'ord_unknown000' }));
    expect((await provider.verifyWebhook(unknown, new Headers())).type).toBe('alipay.unknown');
  });

  it('refuses a gateway reply that is not signed by the Alipay key', async () => {
    const forgedGateway = stubFetch(
      () => new Response(`{"alipay_trade_query_response":${JSON.stringify(paidTrade())},"sign":"AAAA"}`),
    );
    const { db } = fakePendingDb();
    const client = createAlipayClient(
      { appId: APP_ID, privateKey: merchant.pkcs8Pem, publicKey: alipay.spkiPem, env: 'sandbox' },
      forgedGateway.fetch,
    );
    const provider = createAlipayProvider(db, client, { appId: APP_ID, storeName: 'S' });
    await provider.createCheckout(params());
    await expect(provider.confirmPayment!(TRADE)).rejects.toThrow(/signature/);
  });
});

describe('Alipay refund', () => {
  it('refunds the amount Alipay reports, with an idempotent request number', async () => {
    const seen: Record<string, string>[] = [];
    const { provider } = setup((biz, method) => {
      seen.push({ method, ...biz });
      return method === 'alipay.trade.refund'
        ? { code: '10000', msg: 'Success', fund_change: 'Y' }
        : paidTrade();
    });
    await provider.refund!(TRADE);
    const refund = seen.find((s) => s.method === 'alipay.trade.refund')!;
    expect(refund).toMatchObject({ out_trade_no: TRADE, refund_amount: '38.00', out_request_no: `rf_${TRADE}` });
  });

  it('surfaces a rejected refund', async () => {
    const { provider } = setup((_biz, method) =>
      method === 'alipay.trade.refund' ? { code: '40004', sub_code: 'ACQ.REFUND_AMT_NOT_EQUAL_TOTAL' } : paidTrade(),
    );
    await expect(provider.refund!(TRADE)).rejects.toThrow(/rejected/);
  });
});

describe('Alipay client', () => {
  it('signs server-to-server calls and sends a timeout signal', async () => {
    let signal: AbortSignal | null | undefined;
    const gw = gateway(() => ({ code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }));
    const wrapped = (async (u: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return gw.fetch(u, init);
    }) as typeof fetch;
    const client = createAlipayClient(
      { appId: APP_ID, privateKey: merchant.pkcs8Pem, publicKey: alipay.spkiPem, env: 'live' },
      wrapped,
    );
    const r = await client.queryRaw('probe123');
    expect(r.verified).toBe(true);
    expect(gw.calls[0].url).toBe('https://openapi.alipay.com/gateway.do');
    expect(gw.calls[0].headers['content-type']).toContain('application/x-www-form-urlencoded');
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

describe('Alipay notify: retry vs acknowledge (B1)', () => {
  const notify = async () => signedNotify(notifyFields());

  it.each([
    ['unpaid', () => paidTrade({ trade_status: 'WAIT_BUYER_PAY' })],
    ['trade not found yet', () => ({ code: '40004', msg: 'Business Failed', sub_code: 'ACQ.TRADE_NOT_EXIST' })],
    ['a business error', () => ({ code: '20000', msg: 'Service Currently Unavailable', sub_code: 'aop.ACQ.SYSTEM_ERROR' })],
  ])('a FINAL notify whose query says %s must be retried, not acknowledged', async (_name, reply) => {
    const { provider } = setup(reply);
    await provider.createCheckout(params());
    const r = await provider.verifyWebhook(await notify(), new Headers());
    expect(r.retry).toBe(true);
    expect(r.order).toBeUndefined();
  });

  it('a FINAL notify whose query cannot be completed (unverifiable reply, outage) is retried', async () => {
    const forged = stubFetch(() => new Response(`{"alipay_trade_query_response":${JSON.stringify(paidTrade())},"sign":"AAAA"}`));
    const down = stubFetch(() => new Response('oops', { status: 503 }));
    for (const gw of [forged, down]) {
      const { db } = fakePendingDb();
      const client = createAlipayClient(
        { appId: APP_ID, privateKey: merchant.pkcs8Pem, publicKey: alipay.spkiPem, env: 'sandbox' },
        gw.fetch,
      );
      const provider = createAlipayProvider(db, client, { appId: APP_ID, storeName: 'S' });
      await provider.createCheckout(params());
      const r = await provider.verifyWebhook(await notify(), new Headers());
      expect(r.retry).toBe(true);
    }
  });

  it('acknowledges paid, mismatch, unknown order and non-final statuses', async () => {
    const paid = setup(() => paidTrade());
    await paid.provider.createCheckout(params());
    const rp = await paid.provider.verifyWebhook(await notify(), new Headers());
    expect(rp.order).toBeTruthy();
    expect(rp.retry).toBeUndefined();

    const mm = setup(() => paidTrade({ total_amount: '0.01' }));
    await mm.provider.createCheckout(params());
    const rm = await mm.provider.verifyWebhook(await notify(), new Headers());
    expect(rm.type).toBe('alipay.mismatch');
    expect(rm.retry).toBeUndefined();

    const unknown = await paid.provider.verifyWebhook(
      await signedNotify(notifyFields({ out_trade_no: 'ord_unknown000' })),
      new Headers(),
    );
    expect(unknown.type).toBe('alipay.unknown');
    expect(unknown.retry).toBeUndefined();

    const waiting = await paid.provider.verifyWebhook(
      await signedNotify(notifyFields({ trade_status: 'WAIT_BUYER_PAY' })),
      new Headers(),
    );
    expect(waiting.type).toBe('alipay.ignored');
    expect(waiting.retry).toBeUndefined();
  });
});

describe('Alipay payment window is absolute (S2)', () => {
  it('sends time_expire (Beijing time) equal to the pending expiry, and no relative timeout', async () => {
    const { rows, provider } = setup(() => paidTrade());
    const before = Date.now();
    const { url } = await provider.createCheckout(params());
    const biz = JSON.parse(new URL(url).searchParams.get('biz_content')!);
    expect(biz).not.toHaveProperty('timeout_express');
    expect(biz.time_expire).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const expiresAt = Date.parse(String(rows[0].expires_at));
    expect(expiresAt - before).toBeGreaterThan(29 * 60 * 1000);
    expect(expiresAt - before).toBeLessThan(31 * 60 * 1000);
    // time_expire is the same instant, written in UTC+8, to the second.
    const asBeijing = new Date(expiresAt + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    expect(biz.time_expire).toBe(asBeijing);
  });

  it('points return_url at the order page (the page settles on load, nothing in the query is trusted)', async () => {
    const { provider } = setup(() => paidTrade());
    const { url } = await provider.createCheckout(params());
    expect(new URL(url).searchParams.get('return_url')).toBe('https://shop.example/order/otk_abc');
  });
});

describe('Alipay subject', () => {
  it('strips forbidden characters and caps the length', () => {
    expect(alipaySubject('Shop/A=B&C - 1234abcd')).toBe('Shop A B C - 1234abcd');
    expect(alipaySubject('a\nb\tc')).toBe('a b c');
    expect(alipaySubject('/=&')).toBe('Order');
    expect(alipaySubject('x'.repeat(500))).toHaveLength(64);
    expect(alipaySubject('小店/订单')).toBe('小店 订单');
  });
  it('is what goes on the wire', async () => {
    const { provider } = setup(() => paidTrade());
    const { url } = await provider.createCheckout(params());
    const biz = JSON.parse(new URL(url).searchParams.get('biz_content')!);
    expect(biz.subject).not.toMatch(/[\/=&]/);
  });
});

describe('Alipay client drains error bodies', () => {
  it('cancels the body of a non-2xx gateway reply', async () => {
    let cancelled = false;
    const body = new ReadableStream({ cancel: () => void (cancelled = true), pull: (c) => c.enqueue(new Uint8Array([1])) });
    const client = createAlipayClient(
      { appId: APP_ID, privateKey: merchant.pkcs8Pem, publicKey: alipay.spkiPem, env: 'sandbox' },
      (async () => new Response(body, { status: 502 })) as typeof fetch,
    );
    await expect(client.queryRaw('x')).rejects.toThrow(/HTTP 502/);
    expect(cancelled).toBe(true);
  });
});
