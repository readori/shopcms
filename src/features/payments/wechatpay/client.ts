import { importRsaPrivateKey, importRsaPublicKey } from '../crypto/rsa';
import {
  WECHATPAY_API,
  buildAuthorization,
  buildH5Body,
  buildNativeBody,
  decryptResource,
  evaluateTransaction,
  parseNotifyEnvelope,
  randomNonce,
  readNotifyHeaders,
  verifyNotify,
  type NativeOrderInput,
  type TransactionVerdict,
} from './sign';

/**
 * WeChat Pay APIv3 client on plain `fetch`: Native / H5 orders, query by merchant
 * order number, refund, and notification handling. Credentials come in as
 * arguments, so it is testable with a stubbed `fetch`.
 */
export interface WechatPayConfig {
  mchid: string;
  appid: string;
  /** Merchant API certificate serial number. */
  serialNo: string;
  /** Merchant API private key (PKCS#8 / PKCS#1 PEM). */
  privateKey: string;
  /** The 32-byte APIv3 key (decrypts notifications). */
  apiV3Key: string;
  /** WeChat Pay public key + its id (`PUB_KEY_ID_…`), for notification verification. */
  platformPublicKey: string;
  platformPublicKeyId: string;
}

const TIMEOUT_MS = 10_000;

export interface WechatApiResult {
  status: number;
  json: Record<string, unknown> | null;
  /**
   * The reply carried a `Wechatpay-Signature` that verifies, over the exact response
   * bytes, against the configured WeChat Pay public key (and its key id). Nothing in an
   * unverified reply — a code_url, a SUCCESS state, a refund status — may be trusted.
   */
  verified: boolean;
}

/** `weixin://` is the only scheme a Native `code_url` may have (it is rendered as a QR code). */
export function isWeixinCodeUrl(u: unknown): u is string {
  return typeof u === 'string' && u.startsWith('weixin://') && u.length < 2048;
}

/** The H5 jump must stay on WeChat's own https host — it is a redirect target for the buyer. */
export function isWeixinH5Url(u: unknown): u is string {
  if (typeof u !== 'string') return false;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && url.hostname === 'wx.tenpay.com' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function createWechatPayClient(cfg: WechatPayConfig, fetchImpl: typeof fetch = fetch) {
  let keys: Promise<{ priv: CryptoKey; pub: CryptoKey }> | null = null;
  const getKeys = () =>
    (keys ??= Promise.all([
      importRsaPrivateKey(cfg.privateKey),
      importRsaPublicKey(cfg.platformPublicKey),
    ]).then(([priv, pub]) => ({ priv, pub })));

  async function api(
    method: 'GET' | 'POST',
    canonicalUrl: string,
    payload?: Record<string, unknown>,
  ): Promise<WechatApiResult> {
    const { priv } = await getKeys();
    const body = payload ? JSON.stringify(payload) : '';
    const authorization = await buildAuthorization(priv, {
      mchid: cfg.mchid,
      serialNo: cfg.serialNo,
      method,
      canonicalUrl,
      body,
      timestamp: String(Math.floor(Date.now() / 1000)),
      nonce: randomNonce(),
    });
    const res = await fetchImpl(`${WECHATPAY_API}${canonicalUrl}`, {
      method,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        'User-Agent': 'shopcms-wechatpay/1',
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(payload ? { body } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }
    // Same signature scheme as notifications: sign(timestamp\nnonce\nbody\n) with the
    // WeChat Pay platform key, `Wechatpay-Serial` = that key's id, timestamp within ±5 min.
    let verified = false;
    try {
      const { pub } = await getKeys();
      verified = await verifyNotify(
        pub,
        cfg.platformPublicKeyId,
        readNotifyHeaders(res.headers),
        text,
        Math.floor(Date.now() / 1000),
      );
    } catch {
      verified = false;
    }
    return { status: res.status, json, verified };
  }

  /** The reply must be authentic before anything in it is believed. */
  function requireVerified(r: WechatApiResult, what: string): void {
    if (!r.verified) throw new Error(`WeChat Pay ${what}: response signature could not be verified`);
  }

  const queryPath = (outTradeNo: string) =>
    `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${encodeURIComponent(cfg.mchid)}`;

  return {
    /** Native order → the `weixin://` code_url to render as a QR code. */
    async createNative(input: Omit<NativeOrderInput, 'appid' | 'mchid'>): Promise<string> {
      const r = await api(
        'POST',
        '/v3/pay/transactions/native',
        buildNativeBody({ ...input, appid: cfg.appid, mchid: cfg.mchid }),
      );
      const url = r.json?.code_url;
      if (r.status !== 200 || typeof url !== 'string') {
        throw new Error(`WeChat Pay native order failed (${wechatErrorCode(r)})`);
      }
      requireVerified(r, 'native order');
      if (!isWeixinCodeUrl(url)) throw new Error('WeChat Pay native order returned an unexpected code_url');
      return url;
    },

    /** H5 order → the `h5_url` to redirect a mobile browser to. */
    async createH5(
      input: Omit<NativeOrderInput, 'appid' | 'mchid'> & { payerClientIp: string },
    ): Promise<string> {
      const r = await api(
        'POST',
        '/v3/pay/transactions/h5',
        buildH5Body({ ...input, appid: cfg.appid, mchid: cfg.mchid }),
      );
      const url = r.json?.h5_url;
      if (r.status !== 200 || typeof url !== 'string') {
        throw new Error(`WeChat Pay H5 order failed (${wechatErrorCode(r)})`);
      }
      requireVerified(r, 'H5 order');
      if (!isWeixinH5Url(url)) throw new Error('WeChat Pay H5 order returned an unexpected h5_url');
      return url;
    },

    /** Raw query by merchant order number (also used by the admin connection test). */
    queryRaw(outTradeNo: string): Promise<WechatApiResult> {
      return api('GET', queryPath(outTradeNo));
    },

    /** Ask WeChat whether the order is paid for exactly `amountFen`. */
    async queryTransaction(outTradeNo: string, amountFen: number): Promise<TransactionVerdict> {
      const r = await api('GET', queryPath(outTradeNo));
      if (r.status !== 200 || !r.json) {
        throw new Error(`WeChat Pay query failed (${wechatErrorCode(r)})`);
      }
      requireVerified(r, 'query');
      return evaluateTransaction(r.json, {
        outTradeNo,
        amountFen,
        mchid: cfg.mchid,
        appid: cfg.appid,
      });
    },

    /**
     * Full refund. `outRefundNo` makes a retry idempotent on WeChat's side. Only
     * SUCCESS and PROCESSING count as accepted; CLOSED / ABNORMAL mean no money moved.
     */
    async refund(input: {
      outTradeNo: string;
      outRefundNo: string;
      totalFen: number;
      refundFen: number;
    }): Promise<void> {
      const r = await api('POST', '/v3/refund/domestic/refunds', {
        out_trade_no: input.outTradeNo,
        out_refund_no: input.outRefundNo,
        reason: 'Refund',
        amount: { refund: input.refundFen, total: input.totalFen, currency: 'CNY' },
      });
      if (r.status !== 200) throw new Error(`WeChat Pay refund rejected (${wechatErrorCode(r)})`);
      requireVerified(r, 'refund');
      const state = r.json?.status;
      if (state !== 'SUCCESS' && state !== 'PROCESSING') {
        throw new Error(`WeChat Pay refund was not accepted (${typeof state === 'string' ? state : 'unknown'})`);
      }
    },

    /**
     * Authenticate and decrypt a notification. `invalid` covers EVERY failure —
     * bad signature, stale timestamp, wrong key id, undecryptable or malformed —
     * so callers cannot leak which check failed. `ignored` is an authentic event
     * we do not act on (refund notices, …), acknowledged so WeChat stops retrying.
     */
    async openNotification(
      body: string,
      headers: Headers,
      nowSeconds = Math.floor(Date.now() / 1000),
    ): Promise<
      | { kind: 'invalid' }
      | { kind: 'ignored' }
      | { kind: 'transaction'; transaction: Record<string, unknown> }
    > {
      try {
        const { pub } = await getKeys();
        const ok = await verifyNotify(
          pub,
          cfg.platformPublicKeyId,
          readNotifyHeaders(headers),
          body,
          nowSeconds,
        );
        if (!ok) return { kind: 'invalid' };
        const envelope = parseNotifyEnvelope(body);
        if (!envelope) return { kind: 'invalid' };
        if (envelope.event_type !== 'TRANSACTION.SUCCESS') return { kind: 'ignored' };
        const transaction = JSON.parse(
          await decryptResource(cfg.apiV3Key, envelope.resource),
        ) as Record<string, unknown>;
        return { kind: 'transaction', transaction };
      } catch {
        return { kind: 'invalid' };
      }
    },
  };
}

function wechatErrorCode(r: WechatApiResult): string {
  const code = r.json?.code;
  return typeof code === 'string' ? `${r.status} ${code}` : String(r.status);
}

export type WechatPayClient = ReturnType<typeof createWechatPayClient>;
