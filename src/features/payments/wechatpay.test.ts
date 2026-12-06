import { beforeAll, describe, expect, it } from 'vitest';
import { createWechatPayProvider } from './wechatpay';
import { createWechatPayClient } from './wechatpay/client';
import { interpretWechatProbe, notifySigningMessage } from './wechatpay/sign';
import { generateTestKeyPair, referenceEncryptGcm, referenceSign, referenceVerify, type TestKeyPair } from './crypto/testing';
import { fakePendingDb, json, stubFetch, type RecordedCall } from './testDb';
import type { CreateCheckoutParams } from './provider';

const MCHID = '1900000001';
const APPID = 'wx0000000000000000';
const KEY_ID = 'PUB_KEY_ID_TEST0001';
const API_V3 = 'test-only-apiv3-key-0123456789ab';
const TRADE = 'ord_abcdefghjk';
let merchant: TestKeyPair;
let platform: TestKeyPair;
beforeAll(async () => {
  merchant = await generateTestKeyPair();
  platform = await generateTestKeyPair();
});

const params = (over: Partial<CreateCheckoutParams> = {}): CreateCheckoutParams => ({
  lineItems: [{ name: 'Mug', amountCents: 1500, currency: 'cny', quantity: 2 }],
  successUrl: 'https://shop.example/order/otk_abc',
  cancelUrl: 'https://shop.example/cart',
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

const transaction = (over: Record<string, unknown> = {}) => ({
  appid: APPID,
  mchid: MCHID,
  out_trade_no: TRADE,
  transaction_id: '4200000000202601030000000001',
  trade_state: 'SUCCESS',
  amount: { total: 3800, currency: 'CNY', payer_total: 3800 },
  ...over,
});

/** WeChat signs every API reply: sign(timestamp\nnonce\nbody\n) with the platform key. */
async function signReply(res: Response, signer: CryptoKey = platform.privateKey, serial = KEY_ID): Promise<Response> {
  const text = await res.text();
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await referenceSign(signer, notifySigningMessage(ts, 'REPLYNONCE', text));
  return new Response(text, {
    status: res.status,
    headers: {
      'content-type': 'application/json',
      'Wechatpay-Signature': sig,
      'Wechatpay-Timestamp': ts,
      'Wechatpay-Nonce': 'REPLYNONCE',
      'Wechatpay-Serial': serial,
    },
  });
}

type Reply = 'signed' | 'unsigned' | 'forged' | 'wrong-serial';

function setup(
  opts: {
    h5?: boolean;
    txn?: Record<string, unknown> | (() => Record<string, unknown>);
    reply?: Reply;
    queryFails?: boolean;
    codeUrl?: string;
    h5Url?: string;
    refundStatus?: string;
  } = {},
) {
  const raw = async (c: RecordedCall): Promise<Response> => {
    // The API checks the merchant's request signature (WECHATPAY2-SHA256-RSA2048).
    const m = /nonce_str="([^"]+)",signature="([^"]+)",timestamp="(\d+)",serial_no="([^"]+)"/.exec(
      c.headers.authorization ?? '',
    );
    const path = c.url.replace('https://api.mch.weixin.qq.com', '');
    const message = `${c.method}\n${path}\n${m?.[3]}\n${m?.[1]}\n${c.body}\n`;
    if (!m || !(await referenceVerify(merchant.publicKey, message, m[2]))) {
      return json({ code: 'SIGN_ERROR', message: 'bad signature' }, 401);
    }
    if (path.startsWith('/v3/pay/transactions/native')) return json({ code_url: opts.codeUrl ?? 'weixin://wxpay/bizpayurl?pr=abc123' });
    if (path.startsWith('/v3/pay/transactions/h5')) {
      return json({ h5_url: opts.h5Url ?? 'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx1&package=2' });
    }
    if (path.startsWith('/v3/pay/transactions/out-trade-no/')) {
      if (path.includes('probe') || opts.queryFails) return json({ code: 'ORDER_NOT_EXIST' }, 404);
      return json(typeof opts.txn === 'function' ? opts.txn() : (opts.txn ?? transaction()));
    }
    if (path === '/v3/refund/domestic/refunds') return json({ status: opts.refundStatus ?? 'PROCESSING' });
    return json({ code: 'NOT_FOUND' }, 404);
  };
  const api = stubFetch(async (c) => {
    // The SIGN_ERROR reply to a bad request signature is itself unsigned in this stub only
    // when `reply` says so; everything else is signed like the real API.
    const res = await raw(c);
    switch (opts.reply ?? 'signed') {
      case 'unsigned':
        return res;
      case 'forged':
        return signReply(res, merchant.privateKey);
      case 'wrong-serial':
        return signReply(res, platform.privateKey, 'PUB_KEY_ID_OTHER');
      default:
        return signReply(res);
    }
  });
  const { db, rows } = fakePendingDb();
  const client = createWechatPayClient(
    {
      mchid: MCHID,
      appid: APPID,
      serialNo: 'ABCDEF0123456789',
      privateKey: merchant.pkcs1Pem,
      apiV3Key: API_V3,
      platformPublicKey: platform.spkiPem,
      platformPublicKeyId: KEY_ID,
    },
    api.fetch,
  );
  const provider = createWechatPayProvider(db, client, {
    mchid: MCHID,
    storeName: 'Test Shop',
    h5Enabled: opts.h5 ?? false,
  });
  return { api, rows, client, provider };
}

async function notification(txn: Record<string, unknown>, over: { signer?: CryptoKey; serial?: string; ts?: number; event?: string } = {}) {
  const nonce = 'abcdef012345';
  const resource = {
    algorithm: 'AEAD_AES_256_GCM',
    associated_data: 'transaction',
    nonce,
    ciphertext: await referenceEncryptGcm(API_V3, nonce, 'transaction', JSON.stringify(txn)),
  };
  const body = JSON.stringify({ id: 'evt1', event_type: over.event ?? 'TRANSACTION.SUCCESS', resource });
  const ts = String(over.ts ?? Math.floor(Date.now() / 1000));
  const sig = await referenceSign(over.signer ?? platform.privateKey, notifySigningMessage(ts, 'N0NCE', body));
  return {
    body,
    headers: new Headers({
      'Wechatpay-Signature': sig,
      'Wechatpay-Timestamp': ts,
      'Wechatpay-Nonce': 'N0NCE',
      'Wechatpay-Serial': over.serial ?? KEY_ID,
    }),
  };
}

describe('WeChat Pay createCheckout', () => {
  it('creates a Native order in CNY fen and sends the buyer to the QR page', async () => {
    const { api, rows, provider } = setup();
    const { url } = await provider.createCheckout(params({ userAgent: 'Mozilla/5.0 (X11; Linux)' }));
    expect(url).toBe('https://shop.example/pay/otk_abc');
    const call = api.calls.find((c) => c.url.endsWith('/v3/pay/transactions/native'))!;
    expect(call.headers.authorization).toMatch(/^WECHATPAY2-SHA256-RSA2048 mchid="1900000001"/);
    const body = JSON.parse(call.body);
    expect(body).toMatchObject({
      appid: APPID,
      mchid: MCHID,
      out_trade_no: TRADE,
      notify_url: 'https://shop.example/api/webhook/wechatpay',
      amount: { total: 3800, currency: 'CNY' },
    });
    expect(body.time_expire).toMatch(/\+08:00$/);
    expect(rows[0]).toMatchObject({
      payment_hash: TRADE,
      backend: 'wechatpay',
      pay_url: 'weixin://wxpay/bizpayurl?pr=abc123',
      amount_total_cents: 3800,
    });
  });

  it('keeps Chinese buyers on /zh/pay', async () => {
    const { provider } = setup();
    const { url } = await provider.createCheckout(params({ successUrl: 'https://shop.example/zh/order/otk_abc' }));
    expect(url).toBe('https://shop.example/zh/pay/otk_abc');
  });

  it('uses H5 on mobile only when enabled and the client IP is known', async () => {
    const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
    const h5 = setup({ h5: true });
    const { url } = await h5.provider.createCheckout(params({ userAgent: phone, clientIp: '203.0.113.9' }));
    expect(url).toContain('https://wx.tenpay.com/');
    expect(url).toContain(`redirect_url=${encodeURIComponent('https://shop.example/pay/otk_abc')}`);
    const body = JSON.parse(h5.api.calls.find((c) => c.url.endsWith('/transactions/h5'))!.body);
    expect(body.scene_info).toEqual({ payer_client_ip: '203.0.113.9', h5_info: { type: 'Wap' } });
    expect(h5.rows[0].pay_url).toBeNull();

    // Not enabled → QR page even on a phone. No IP → QR page too.
    const off = setup({ h5: false });
    expect((await off.provider.createCheckout(params({ userAgent: phone, clientIp: '203.0.113.9' }))).url).toBe(
      'https://shop.example/pay/otk_abc',
    );
    // Inside WeChat's own browser H5 is not allowed (that needs JSAPI): QR page again.
    const inApp = setup({ h5: true });
    expect(
      (
        await inApp.provider.createCheckout(
          params({ userAgent: `${phone} MicroMessenger/8.0.40`, clientIp: '203.0.113.9' }),
        )
      ).url,
    ).toBe('https://shop.example/pay/otk_abc');
    const noIp = setup({ h5: true });
    expect((await noIp.provider.createCheckout(params({ userAgent: phone }))).url).toBe('https://shop.example/pay/otk_abc');
  });

  it('refuses a non-CNY order before calling WeChat', async () => {
    const { api, provider } = setup();
    await expect(
      provider.createCheckout(params({ lineItems: [{ name: 'M', amountCents: 100, currency: 'usd', quantity: 1 }] })),
    ).rejects.toThrow(/CNY/);
    expect(api.calls).toHaveLength(0);
  });
});

describe('WeChat Pay notification', () => {
  it('verifies, decrypts, then confirms by querying the order', async () => {
    const { api, provider } = setup();
    await provider.createCheckout(params());
    const n = await notification(transaction());
    const result = await provider.verifyWebhook(n.body, n.headers);
    expect(result.type).toBe('wechatpay.paid');
    expect(result.order).toMatchObject({
      providerSessionId: TRADE,
      providerPaymentId: '4200000000202601030000000001',
      amountTotalCents: 3800,
      currency: 'CNY',
    });
    expect(api.calls.some((c) => c.method === 'GET' && c.url.includes(`/out-trade-no/${TRADE}`))).toBe(true);
  });

  it('rejects bad signatures, wrong key ids, stale timestamps and tampered bodies — without any API call', async () => {
    const { api, provider } = setup();
    await provider.createCheckout(params());
    const before = api.calls.length;
    const bad = [
      await notification(transaction(), { signer: merchant.privateKey }),
      await notification(transaction(), { serial: 'PUB_KEY_ID_OTHER' }),
      await notification(transaction(), { ts: Math.floor(Date.now() / 1000) - 3600 }),
    ];
    for (const n of bad) await expect(provider.verifyWebhook(n.body, n.headers)).rejects.toThrow();
    const good = await notification(transaction());
    await expect(provider.verifyWebhook(good.body + ' ', good.headers)).rejects.toThrow();
    await expect(provider.verifyWebhook('{}', new Headers())).rejects.toThrow();
    expect(api.calls.length).toBe(before);
  });

  it('does not trust the notification: a query that disagrees records nothing', async () => {
    const wrongAmount = setup({ txn: transaction({ amount: { total: 1, currency: 'CNY' } }) });
    await wrongAmount.provider.createCheckout(params());
    const n = await notification(transaction());
    const r = await wrongAmount.provider.verifyWebhook(n.body, n.headers);
    expect(r.type).toBe('wechatpay.mismatch');
    expect(r.order).toBeUndefined();

    const notPaid = setup({ txn: transaction({ trade_state: 'NOTPAY' }) });
    await notPaid.provider.createCheckout(params());
    const n2 = await notification(transaction());
    expect((await notPaid.provider.verifyWebhook(n2.body, n2.headers)).type).toBe('wechatpay.unpaid');
  });

  it('acknowledges authentic non-payment events and ignores another merchant', async () => {
    const { provider } = setup();
    await provider.createCheckout(params());
    const refundEvt = await notification(transaction(), { event: 'REFUND.SUCCESS' });
    expect((await provider.verifyWebhook(refundEvt.body, refundEvt.headers)).type).toBe('wechatpay.ignored');
    const other = await notification(transaction({ mchid: '1999999999' }));
    expect((await provider.verifyWebhook(other.body, other.headers)).type).toBe('wechatpay.unknown');
  });
});

describe('WeChat Pay confirmPayment (pay-page poll)', () => {
  it('reports unpaid, then paid, from the provider query', async () => {
    let state = 'NOTPAY';
    const { provider } = setup({ txn: () => transaction({ trade_state: state }) });
    await provider.createCheckout(params());
    expect((await provider.confirmPayment!(TRADE)).order).toBeUndefined();
    state = 'SUCCESS';
    expect((await provider.confirmPayment!(TRADE)).order?.providerSessionId).toBe(TRADE);
    expect((await provider.confirmPayment!('ord_unknown000')).type).toBe('wechatpay.unknown');
  });
});

describe('WeChat Pay refund and connection probe', () => {
  it('refunds the full paid amount with an idempotent refund number', async () => {
    const { api, provider } = setup();
    await provider.refund!(TRADE);
    const call = api.calls.find((c) => c.url.endsWith('/v3/refund/domestic/refunds'))!;
    expect(JSON.parse(call.body)).toMatchObject({
      out_trade_no: TRADE,
      out_refund_no: `rf_${TRADE}`,
      amount: { refund: 3800, total: 3800, currency: 'CNY' },
    });
  });

  it('a probe for an unknown order is answered ORDER_NOT_EXIST only if our signature verified', async () => {
    const { client } = setup();
    const r = await client.queryRaw('probe123');
    expect(r.status).toBe(404);
    expect(r.json?.code).toBe('ORDER_NOT_EXIST');
    expect(r.verified).toBe(true);
  });

  it('every request carries a timeout signal', async () => {
    let signal: AbortSignal | null | undefined;
    const spy = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return json({ code: 'ORDER_NOT_EXIST' }, 404);
    }) as typeof fetch;
    const client = createWechatPayClient(
      {
        mchid: MCHID,
        appid: APPID,
        serialNo: 'ABCDEF01',
        privateKey: merchant.pkcs8Pem,
        apiV3Key: API_V3,
        platformPublicKey: platform.spkiPem,
        platformPublicKeyId: KEY_ID,
      },
      spy,
    );
    await client.queryRaw('probe1');
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

describe('WeChat Pay API replies are signature-verified (S4)', () => {
  const unverifiable: Reply[] = ['unsigned', 'forged', 'wrong-serial'];

  it.each(unverifiable)('a query reply that is %s is never believed', async (reply) => {
    const s = setup({ reply });
    s.rows.push({
      public_id: TRADE, payment_hash: TRADE, backend: 'wechatpay', amount_total_cents: 3800,
      currency: 'CNY', status: 'pending', items: '[]', shipping_cents: 800,
    });
    await expect(s.provider.confirmPayment!(TRADE)).rejects.toThrow(/signature/);
  });

  it.each(unverifiable)('a Native order reply that is %s is refused (no QR, no pending row)', async (reply) => {
    const { provider, rows } = setup({ reply });
    await expect(provider.createCheckout(params())).rejects.toThrow(/signature/);
    expect(rows).toHaveLength(0);
  });

  it('a refund reply that is not verifiable is not recorded as accepted', async () => {
    const s = setup({ reply: 'forged' });
    await expect(s.provider.refund!(TRADE)).rejects.toThrow(/signature/);
  });

  it('the probe reports an unverifiable ORDER_NOT_EXIST as a public-key / key-id problem', async () => {
    const good = await setup().client.queryRaw('probe1');
    expect(interpretWechatProbe(good.status, good.json, good.verified).ok).toBe(true);
    for (const reply of unverifiable) {
      const r = await setup({ reply }).client.queryRaw('probe1');
      expect(r.verified).toBe(false);
      expect(interpretWechatProbe(r.status, r.json, r.verified)).toMatchObject({
        ok: false,
        message: expect.stringContaining('public key'),
      });
    }
  });
});

describe('WeChat Pay provider URLs fail closed', () => {
  it('refuses a code_url that is not weixin://', async () => {
    const { provider, rows } = setup({ codeUrl: 'https://evil.example/qr' });
    await expect(provider.createCheckout(params())).rejects.toThrow(/code_url/);
    expect(rows).toHaveLength(0);
  });

  it('refuses an h5_url off https://wx.tenpay.com', async () => {
    const mobile = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
    for (const h5Url of [
      'https://wx.tenpay.com.evil.example/x',
      'http://wx.tenpay.com/x',
      'https://evil.example/wx.tenpay.com',
    ]) {
      const { provider, rows } = setup({ h5: true, h5Url });
      await expect(
        provider.createCheckout(params({ userAgent: mobile, clientIp: '203.0.113.9' })),
      ).rejects.toThrow(/h5_url/);
      expect(rows).toHaveLength(0);
    }
  });
});

describe('WeChat Pay refund status', () => {
  it.each(['SUCCESS', 'PROCESSING'])('accepts %s', async (refundStatus) => {
    await expect(setup({ refundStatus }).provider.refund!(TRADE)).resolves.toBeUndefined();
  });
  it.each(['ABNORMAL', 'CLOSED', ''])('does not treat %j as refunded', async (refundStatus) => {
    await expect(setup({ refundStatus }).provider.refund!(TRADE)).rejects.toThrow(/not accepted/);
  });
});

describe('WeChat Pay notify: retry vs acknowledge (B1)', () => {
  async function pendingSetup(txn: () => Record<string, unknown>) {
    const s = setup({ txn });
    await s.provider.createCheckout(params());
    return s;
  }

  it('asks for a retry when the query says NOTPAY for a TRANSACTION.SUCCESS notice', async () => {
    const { provider } = await pendingSetup(() => transaction({ trade_state: 'NOTPAY' }));
    const n = await notification(transaction());
    const r = await provider.verifyWebhook(n.body, n.headers);
    expect(r.retry).toBe(true);
    expect(r.order).toBeUndefined();
  });

  it('asks for a retry when the query itself fails (ORDER_NOT_EXIST / outage)', async () => {
    const s = setup({ queryFails: true });
    await s.provider.createCheckout(params());
    const n = await notification(transaction());
    const r = await s.provider.verifyWebhook(n.body, n.headers);
    expect(r.retry).toBe(true);
    expect(r.order).toBeUndefined();
  });

  it('acknowledges a paid result, an amount mismatch and an unknown order (no retry)', async () => {
    const paid = await pendingSetup(() => transaction());
    const n = await notification(transaction());
    const rPaid = await paid.provider.verifyWebhook(n.body, n.headers);
    expect(rPaid.order).toBeTruthy();
    expect(rPaid.retry).toBeUndefined();

    const mismatch = await pendingSetup(() => transaction({ amount: { total: 1, currency: 'CNY' } }));
    const rMismatch = await mismatch.provider.verifyWebhook(n.body, n.headers);
    expect(rMismatch.type).toBe('wechatpay.mismatch');
    expect(rMismatch.retry).toBeUndefined();

    const unknown = setup();
    const rUnknown = await unknown.provider.verifyWebhook(n.body, n.headers);
    expect(rUnknown.type).toBe('wechatpay.unknown');
    expect(rUnknown.retry).toBeUndefined();
  });
});
