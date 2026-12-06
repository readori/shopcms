import { beforeAll, describe, expect, it } from 'vitest';
import { importRsaPrivateKey, importRsaPublicKey, base64ToBytes, bytesToBase64 } from '../crypto/rsa';
import {
  generateTestKeyPair,
  referenceEncryptGcm,
  referenceSign,
  referenceVerify,
  type TestKeyPair,
} from '../crypto/testing';
import {
  buildAuthorization,
  buildH5Body,
  buildNativeBody,
  decryptResource,
  evaluateTransaction,
  h5RedirectUrl,
  interpretWechatProbe,
  notifySigningMessage,
  parseNotifyEnvelope,
  readNotifyHeaders,
  requestSigningMessage,
  rfc3339Beijing,
  verifyNotify,
  randomNonce,
} from './sign';

let merchant: TestKeyPair;
let platform: TestKeyPair;
beforeAll(async () => {
  merchant = await generateTestKeyPair();
  platform = await generateTestKeyPair();
});

// A test-only 32-byte key; not a credential.
const API_V3_KEY = 'test-only-apiv3-key-0123456789ab';

const encrypt = (plain: string, nonce: string, aad: string) =>
  referenceEncryptGcm(API_V3_KEY, nonce, aad, plain);

describe('request signing', () => {
  it('builds the documented message layout', () => {
    expect(requestSigningMessage('post', '/v3/pay/transactions/native', '1554208460', 'abc', '{"a":1}')).toBe(
      'POST\n/v3/pay/transactions/native\n1554208460\nabc\n{"a":1}\n',
    );
    expect(requestSigningMessage('GET', '/v3/pay/transactions/out-trade-no/x?mchid=1', '1', 'n', '')).toBe(
      'GET\n/v3/pay/transactions/out-trade-no/x?mchid=1\n1\nn\n\n',
    );
  });

  it('produces an Authorization header whose signature verifies', async () => {
    const key = await importRsaPrivateKey(merchant.pkcs8Pem);
    const header = await buildAuthorization(key, {
      mchid: '1900000001',
      serialNo: 'ABCDEF0123',
      method: 'POST',
      canonicalUrl: '/v3/pay/transactions/native',
      body: '{"x":1}',
      timestamp: '1700000000',
      nonce: 'NONCE123',
    });
    const m = /^WECHATPAY2-SHA256-RSA2048 mchid="1900000001",nonce_str="NONCE123",signature="([^"]+)",timestamp="1700000000",serial_no="ABCDEF0123"$/.exec(
      header,
    );
    expect(m).not.toBeNull();
    expect(
      await referenceVerify(
        merchant.publicKey,
        'POST\n/v3/pay/transactions/native\n1700000000\nNONCE123\n{"x":1}\n',
        m![1],
      ),
    ).toBe(true);
  });

  it('generates 32-character alphanumeric nonces', () => {
    expect(randomNonce()).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(randomNonce()).not.toBe(randomNonce());
  });
});

describe('notification verification', () => {
  const body = '{"id":"evt","event_type":"TRANSACTION.SUCCESS","resource":{}}';
  const now = 1_700_000_000;
  const sign = (timestamp: string, nonce: string, b = body, signer?: CryptoKey) =>
    referenceSign(signer ?? platform.privateKey, notifySigningMessage(timestamp, nonce, b));
  const headers = async (over: Record<string, string> = {}) => {
    const h = new Headers({
      'Wechatpay-Signature': await sign(String(now), 'nonce1'),
      'Wechatpay-Timestamp': String(now),
      'Wechatpay-Nonce': 'nonce1',
      'Wechatpay-Serial': 'PUB_KEY_ID_TEST',
    });
    for (const [k, v] of Object.entries(over)) h.set(k, v);
    return readNotifyHeaders(h);
  };

  it('accepts a good signature from the configured key id', async () => {
    const pub = await importRsaPublicKey(platform.spkiPem);
    expect(await verifyNotify(pub, 'PUB_KEY_ID_TEST', await headers(), body, now)).toBe(true);
  });

  it('rejects a tampered body, a forged signer, a wrong key id and missing headers', async () => {
    const pub = await importRsaPublicKey(platform.spkiPem);
    expect(await verifyNotify(pub, 'PUB_KEY_ID_TEST', await headers(), body + ' ', now)).toBe(false);
    expect(
      await verifyNotify(
        pub,
        'PUB_KEY_ID_TEST',
        await headers({
          'Wechatpay-Signature': await sign(String(now), 'nonce1', body, merchant.privateKey),
        }),
        body,
        now,
      ),
    ).toBe(false);
    expect(await verifyNotify(pub, 'PUB_KEY_ID_OTHER', await headers(), body, now)).toBe(false);
    expect(
      await verifyNotify(pub, 'PUB_KEY_ID_TEST', readNotifyHeaders(new Headers()), body, now),
    ).toBe(false);
  });

  it('enforces the ±5 minute window on a validly signed message', async () => {
    const pub = await importRsaPublicKey(platform.spkiPem);
    const at = async (offset: number) => {
      const ts = String(now + offset);
      return headers({ 'Wechatpay-Timestamp': ts, 'Wechatpay-Signature': await sign(ts, 'nonce1') });
    };
    expect(await verifyNotify(pub, 'PUB_KEY_ID_TEST', await at(-299), body, now)).toBe(true);
    expect(await verifyNotify(pub, 'PUB_KEY_ID_TEST', await at(299), body, now)).toBe(true);
    expect(await verifyNotify(pub, 'PUB_KEY_ID_TEST', await at(-301), body, now)).toBe(false);
    expect(await verifyNotify(pub, 'PUB_KEY_ID_TEST', await at(301), body, now)).toBe(false);
  });
});

describe('resource decryption (AES-256-GCM)', () => {
  const txn = JSON.stringify({ out_trade_no: 'ord_abcdefghjk', trade_state: 'SUCCESS' });
  const nonce = 'abcdef012345'; // 12 bytes
  const aad = 'transaction';

  it('decrypts what an independent implementation encrypted', async () => {
    const out = await decryptResource(API_V3_KEY, {
      ciphertext: await encrypt(txn, nonce, aad),
      nonce,
      associated_data: aad,
    });
    expect(out).toBe(txn);
  });

  it('handles an absent associated_data', async () => {
    const out = await decryptResource(API_V3_KEY, {
      ciphertext: await encrypt(txn, nonce, ''),
      nonce,
    });
    expect(out).toBe(txn);
  });

  it('fails on a wrong key, wrong aad, tampered ciphertext and a short key', async () => {
    const good = { ciphertext: await encrypt(txn, nonce, aad), nonce, associated_data: aad };
    await expect(decryptResource('x'.repeat(32), good)).rejects.toThrow();
    await expect(decryptResource(API_V3_KEY, { ...good, associated_data: 'other' })).rejects.toThrow();
    const bytes = base64ToBytes(good.ciphertext);
    bytes[0] ^= 1;
    await expect(
      decryptResource(API_V3_KEY, { ...good, ciphertext: bytesToBase64(bytes) }),
    ).rejects.toThrow();
    await expect(decryptResource('short', good)).rejects.toThrow(/32 bytes/);
  });
});

describe('notification envelope', () => {
  it('requires an AEAD_AES_256_GCM resource', () => {
    expect(parseNotifyEnvelope('{"resource":{"ciphertext":"x","nonce":"y"}}')).not.toBeNull();
    expect(
      parseNotifyEnvelope('{"resource":{"algorithm":"AEAD_AES_256_GCM","ciphertext":"x","nonce":"y"}}'),
    ).not.toBeNull();
    expect(parseNotifyEnvelope('{"resource":{"algorithm":"OTHER","ciphertext":"x","nonce":"y"}}')).toBeNull();
    expect(parseNotifyEnvelope('{"resource":{}}')).toBeNull();
    expect(parseNotifyEnvelope('not json')).toBeNull();
  });
});

describe('order bodies', () => {
  const base = {
    appid: 'wx0000000000000000',
    mchid: '1900000001',
    description: 'Shop order',
    outTradeNo: 'ord_abcdefghjk',
    notifyUrl: 'https://shop.example/api/webhook/wechatpay',
    amountFen: 1230,
    expiresAt: new Date('2026-01-02T20:30:05Z'),
  };
  it('builds a native body in CNY fen with a Beijing-time expiry', () => {
    expect(buildNativeBody(base)).toEqual({
      appid: 'wx0000000000000000',
      mchid: '1900000001',
      description: 'Shop order',
      out_trade_no: 'ord_abcdefghjk',
      time_expire: '2026-01-03T04:30:05+08:00',
      notify_url: 'https://shop.example/api/webhook/wechatpay',
      amount: { total: 1230, currency: 'CNY' },
    });
    expect(rfc3339Beijing(new Date('2026-06-30T16:00:00Z'))).toBe('2026-07-01T00:00:00+08:00');
  });
  it('adds scene_info for H5 and appends the landing page to the jump URL', () => {
    expect(buildH5Body({ ...base, payerClientIp: '203.0.113.9' }).scene_info).toEqual({
      payer_client_ip: '203.0.113.9',
      h5_info: { type: 'Wap' },
    });
    expect(h5RedirectUrl('https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx1&package=2', 'https://shop.example/pay/otk_x')).toBe(
      'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx1&package=2&redirect_url=https%3A%2F%2Fshop.example%2Fpay%2Fotk_x',
    );
  });
});

describe('evaluateTransaction', () => {
  const expected = { outTradeNo: 'ord_abcdefghjk', amountFen: 1230, mchid: '1900000001', appid: 'wx1' };
  const ok = {
    out_trade_no: 'ord_abcdefghjk',
    mchid: '1900000001',
    appid: 'wx1',
    trade_state: 'SUCCESS',
    transaction_id: 'T1',
    amount: { total: 1230, currency: 'CNY', payer_total: 1230 },
  };
  it('accepts only SUCCESS with matching merchant, order, currency and amount', () => {
    expect(evaluateTransaction(ok, expected)).toEqual({ status: 'paid', transactionId: 'T1' });
    expect(evaluateTransaction({ ...ok, trade_state: 'NOTPAY' }, expected)).toEqual({ status: 'unpaid', state: 'NOTPAY' });
    expect(evaluateTransaction({ ...ok, trade_state: 'REFUND' }, expected).status).toBe('unpaid');
    expect(evaluateTransaction({ ...ok, amount: { total: 1229, currency: 'CNY' } }, expected).status).toBe('mismatch');
    expect(evaluateTransaction({ ...ok, amount: { total: 1230, currency: 'USD' } }, expected).status).toBe('mismatch');
    expect(evaluateTransaction({ ...ok, out_trade_no: 'other' }, expected).status).toBe('mismatch');
    expect(evaluateTransaction({ ...ok, mchid: '999' }, expected).status).toBe('mismatch');
    expect(evaluateTransaction({ ...ok, amount: { total: '1230', currency: 'CNY' } }, expected).status).toBe('mismatch');
  });
});

describe('interpretWechatProbe', () => {
  it('accepts an authenticated "order does not exist"', () => {
    expect(interpretWechatProbe(404, { code: 'ORDER_NOT_EXIST' }, true).ok).toBe(true);
    // ...but the same reply with a signature that does not verify is a key / key-id problem.
    expect(interpretWechatProbe(404, { code: 'ORDER_NOT_EXIST' }, false)).toMatchObject({ ok: false });
  });
  it('flags signature, merchant and unknown failures', () => {
    expect(interpretWechatProbe(401, { code: 'SIGN_ERROR' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('private key'),
    });
    expect(interpretWechatProbe(400, { code: 'MCH_NOT_EXISTS' }).ok).toBe(false);
    expect(interpretWechatProbe(500, null).ok).toBe(false);
  });
});
