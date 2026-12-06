import { beforeAll, describe, expect, it } from 'vitest';
import { importRsaPrivateKey, importRsaPublicKey } from '../crypto/rsa';
import { generateTestKeyPair, referenceSign, referenceVerify, type TestKeyPair } from '../crypto/testing';
import {
  alipayPayMethod,
  alipayTimestamp,
  buildGatewayForm,
  buildGatewayParams,
  buildGatewayUrl,
  buildPayBiz,
  evaluateTradeQuery,
  interpretAlipayProbe,
  extractResponseNode,
  parseGatewayResponse,
  parseNotifyBody,
  signGatewayParams,
  signingString,
  verifyNotifySignature,
  ALIPAY_GATEWAYS,
} from './sign';

let merchant: TestKeyPair;
let alipay: TestKeyPair;
beforeAll(async () => {
  merchant = await generateTestKeyPair();
  alipay = await generateTestKeyPair();
});

describe('signingString', () => {
  it('sorts by name, drops empty values and sign, keeps sign_type for requests', () => {
    expect(
      signingString({ b: '2', a: '1', sign: 'zzz', empty: '', none: undefined, sign_type: 'RSA2' }),
    ).toBe('a=1&b=2&sign_type=RSA2');
  });
  it('drops sign_type when verifying a notification', () => {
    expect(signingString({ b: '2', a: '1', sign_type: 'RSA2' }, { excludeSignType: true })).toBe(
      'a=1&b=2',
    );
  });
});

describe('alipayTimestamp', () => {
  it('is Beijing time', () => {
    expect(alipayTimestamp(new Date('2026-01-02T20:30:05Z'))).toBe('2026-01-03 04:30:05');
  });
});

describe('request building and signing', () => {
  it('builds a page.pay URL whose signature the Alipay-side check accepts', async () => {
    const key = await importRsaPrivateKey(merchant.pkcs8Pem);
    const params = buildGatewayParams({
      appId: '2021000000000000',
      method: alipayPayMethod(false),
      timestamp: '2026-01-03 04:30:05',
      notifyUrl: 'https://shop.example/api/webhook/alipay',
      returnUrl: 'https://shop.example/order/otk_x',
      bizContent: buildPayBiz({
        outTradeNo: 'ord_abcdefghjk',
        totalAmount: '12.30',
        subject: 'My Shop order',
        mobile: false,
        expireAt: new Date('2026-01-03T04:00:00Z'),
      }),
    });
    expect(params.method).toBe('alipay.trade.page.pay');
    expect(JSON.parse(params.biz_content)).toMatchObject({
      out_trade_no: 'ord_abcdefghjk',
      total_amount: '12.30',
      product_code: 'FAST_INSTANT_TRADE_PAY',
      time_expire: '2026-01-03 12:00:00', // Beijing time, absolute
    });
    expect(JSON.parse(params.biz_content)).not.toHaveProperty('timeout_express');
    expect(JSON.parse(params.biz_content)).toMatchObject({
    });
    const signed = await signGatewayParams(key, params);
    const url = new URL(buildGatewayUrl(ALIPAY_GATEWAYS.sandbox, signed));
    expect(url.origin + url.pathname).toBe('https://openapi-sandbox.dl.alipaydev.com/gateway.do');
    // What the gateway does: rebuild the sign string from the decoded query.
    const received = Object.fromEntries(url.searchParams);
    expect(await referenceVerify(merchant.publicKey, signingString(received), received.sign)).toBe(true);
  });

  it('uses wap.pay and the mobile product code on phones', () => {
    expect(alipayPayMethod(true)).toBe('alipay.trade.wap.pay');
    const biz = buildPayBiz({
      outTradeNo: 'o',
      totalAmount: '1.00',
      subject: 's',
      mobile: true,
      expireAt: new Date('2026-01-03T04:00:00Z'),
      quitUrl: 'https://shop.example/cart',
    });
    expect(biz).toMatchObject({ product_code: 'QUICK_WAP_WAY', quit_url: 'https://shop.example/cart' });
  });

  it('form-encodes server-to-server bodies', () => {
    expect(buildGatewayForm({ a: '1 2', b: 'x&y' })).toBe('a=1+2&b=x%26y');
  });
});

describe('notification verification', () => {
  const sendNotify = async (fields: Record<string, string>) => {
    const sign = await referenceSign(
      alipay.privateKey,
      signingString({ ...fields }, { excludeSignType: true }),
    );
    return new URLSearchParams({ ...fields, sign_type: 'RSA2', sign }).toString();
  };
  const fields = {
    app_id: '2021000000000000',
    out_trade_no: 'ord_abcdefghjk',
    trade_status: 'TRADE_SUCCESS',
    total_amount: '12.30',
    subject: '店铺 订单 + 1',
  };

  it('accepts a correctly signed notification', async () => {
    const pub = await importRsaPublicKey(alipay.spkiPem);
    expect(await verifyNotifySignature(pub, parseNotifyBody(await sendNotify(fields)))).toBe(true);
  });

  it('rejects tampering, a wrong signer, a missing sign and a non-RSA2 sign_type', async () => {
    const pub = await importRsaPublicKey(alipay.spkiPem);
    const body = await sendNotify(fields);
    const tampered = parseNotifyBody(body);
    tampered.total_amount = '0.01';
    expect(await verifyNotifySignature(pub, tampered)).toBe(false);

    const forged = parseNotifyBody(body);
    forged.sign = await referenceSign(
      merchant.privateKey,
      signingString(fields, { excludeSignType: true }),
    );
    expect(await verifyNotifySignature(pub, forged)).toBe(false);

    const unsigned = parseNotifyBody(body);
    delete unsigned.sign;
    expect(await verifyNotifySignature(pub, unsigned)).toBe(false);

    const wrongType = parseNotifyBody(body);
    wrongType.sign_type = 'RSA';
    expect(await verifyNotifySignature(pub, wrongType)).toBe(false);
  });
});

describe('gateway response parsing', () => {
  const node = '{"code":"10000","msg":"Success","out_trade_no":"ord_abcdefghjk","total_amount":"12.30","trade_status":"TRADE_SUCCESS","trade_no":"2026010322001400000000000001","note":"has } brace and \\" quote"}';
  const reply = async (n: string, signer?: CryptoKey) => {
    const sign = await referenceSign(signer ?? alipay.privateKey, n);
    return `{"alipay_trade_query_response":${n},"sign":"${sign}"}`;
  };

  it('extracts the raw node text even with braces and quotes inside strings', async () => {
    expect(extractResponseNode(await reply(node), 'alipay_trade_query_response')).toBe(node);
    expect(extractResponseNode('{"a":1}', 'alipay_trade_query_response')).toBeNull();
  });

  it('verifies the signature over the exact raw node', async () => {
    const pub = await importRsaPublicKey(alipay.spkiPem);
    const ok = await parseGatewayResponse(pub, await reply(node), 'alipay.trade.query');
    expect(ok?.verified).toBe(true);
    const forged = await parseGatewayResponse(
      pub,
      await reply(node, merchant.privateKey),
      'alipay.trade.query',
    );
    expect(forged?.verified).toBe(false);
    // Pretty-printing the same JSON must not verify: the signature covers raw bytes.
    const respaced = (await reply(node)).replace('"code":"10000"', '"code": "10000"');
    expect((await parseGatewayResponse(pub, respaced, 'alipay.trade.query'))?.verified).toBe(false);
  });

  it('reports unsigned error responses and non-gateway text', async () => {
    const pub = await importRsaPublicKey(alipay.spkiPem);
    const err = await parseGatewayResponse(
      pub,
      '{"error_response":{"code":"40002","sub_code":"isv.invalid-signature"}}',
      'alipay.trade.query',
    );
    expect(err).toMatchObject({ unsigned: true, verified: false });
    expect(await parseGatewayResponse(pub, '<html>', 'alipay.trade.query')).toBeNull();
  });
});

describe('evaluateTradeQuery', () => {
  const expected = { outTradeNo: 'ord_abcdefghjk', amountMinor: 1230 };
  const paid = {
    code: '10000',
    trade_status: 'TRADE_SUCCESS',
    out_trade_no: 'ord_abcdefghjk',
    total_amount: '12.30',
    trade_no: 'T1',
  };
  it('accepts TRADE_SUCCESS / TRADE_FINISHED with matching trade and amount', () => {
    expect(evaluateTradeQuery(paid, expected)).toEqual({ status: 'paid', tradeNo: 'T1' });
    expect(evaluateTradeQuery({ ...paid, trade_status: 'TRADE_FINISHED' }, expected).status).toBe('paid');
  });
  it('refuses other states, other orders and other amounts', () => {
    expect(evaluateTradeQuery({ ...paid, trade_status: 'WAIT_BUYER_PAY' }, expected).status).toBe('unpaid');
    expect(evaluateTradeQuery({ ...paid, trade_status: 'TRADE_CLOSED' }, expected).status).toBe('unpaid');
    expect(evaluateTradeQuery({ ...paid, total_amount: '12.31' }, expected).status).toBe('mismatch');
    expect(evaluateTradeQuery({ ...paid, out_trade_no: 'other' }, expected).status).toBe('mismatch');
  });
  it('separates "no such trade" from errors', () => {
    expect(
      evaluateTradeQuery({ code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }, expected).status,
    ).toBe('not_found');
    expect(evaluateTradeQuery({ code: '40002', sub_code: 'isv.invalid-signature' }, expected)).toEqual({
      status: 'error',
      code: '40002',
    });
  });
});

describe('interpretAlipayProbe', () => {
  const mk = (body: Record<string, unknown>, verified: boolean, unsigned = false) => ({
    body,
    verified,
    unsigned,
  });
  it('is OK only for a VERIFIED "trade does not exist"', () => {
    expect(interpretAlipayProbe(mk({ code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }, true)).ok).toBe(true);
    expect(interpretAlipayProbe(mk({ code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }, false, true)).ok).toBe(false);
  });
  it('points at the Alipay public key when the reply does not verify', () => {
    const r = interpretAlipayProbe(mk({ code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }, false));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Alipay public key/);
  });
  it('explains signature and app id failures', () => {
    expect(interpretAlipayProbe(mk({ code: '40002', sub_code: 'isv.invalid-signature' }, false, true)).message).toMatch(/private key/);
    expect(interpretAlipayProbe(mk({ code: '40001', sub_code: 'isv.invalid-app-id' }, false, true)).message).toMatch(/app ID/);
    expect(interpretAlipayProbe(mk({ code: '20000', sub_code: 'aop.unknow-error' }, true)).ok).toBe(false);
  });
});
