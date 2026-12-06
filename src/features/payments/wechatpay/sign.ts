import { base64ToBytes, rsaSha256Sign, rsaSha256Verify } from '../crypto/rsa';

/**
 * WeChat Pay APIv3 — pure request signing, notification verification and
 * AES-256-GCM decryption. No network, no runtime bindings.
 */

export const WECHATPAY_API = 'https://api.mch.weixin.qq.com';

/** Notification timestamps older (or newer) than this are rejected as replays. */
export const NOTIFY_TOLERANCE_SECONDS = 5 * 60;

/** `${METHOD}\n${path?query}\n${timestamp}\n${nonce}\n${body}\n` — what the merchant signs. */
export function requestSigningMessage(
  method: string,
  canonicalUrl: string,
  timestamp: string,
  nonce: string,
  body: string,
): string {
  return `${method.toUpperCase()}\n${canonicalUrl}\n${timestamp}\n${nonce}\n${body}\n`;
}

export interface AuthInput {
  mchid: string;
  /** Merchant API certificate serial number. */
  serialNo: string;
  method: string;
  canonicalUrl: string;
  body: string;
  timestamp: string;
  nonce: string;
}

/** The `Authorization` header value: `WECHATPAY2-SHA256-RSA2048 mchid="…",…`. */
export async function buildAuthorization(key: CryptoKey, input: AuthInput): Promise<string> {
  const signature = await rsaSha256Sign(
    key,
    requestSigningMessage(
      input.method,
      input.canonicalUrl,
      input.timestamp,
      input.nonce,
      input.body,
    ),
  );
  return (
    `WECHATPAY2-SHA256-RSA2048 mchid="${input.mchid}",nonce_str="${input.nonce}",` +
    `signature="${signature}",timestamp="${input.timestamp}",serial_no="${input.serialNo}"`
  );
}

/** Random alphanumeric nonce (APIv3 allows up to 32 characters). */
export function randomNonce(length = 32): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

/** `${timestamp}\n${nonce}\n${body}\n` — what WeChat signs on responses and notifications. */
export function notifySigningMessage(timestamp: string, nonce: string, body: string): string {
  return `${timestamp}\n${nonce}\n${body}\n`;
}

export interface NotifyHeaders {
  signature: string | null;
  timestamp: string | null;
  nonce: string | null;
  serial: string | null;
}

export function readNotifyHeaders(headers: Headers): NotifyHeaders {
  return {
    signature: headers.get('wechatpay-signature'),
    timestamp: headers.get('wechatpay-timestamp'),
    nonce: headers.get('wechatpay-nonce'),
    serial: headers.get('wechatpay-serial'),
  };
}

/**
 * Authenticate a notification: all four headers present, the key id is the one
 * we hold, the timestamp is within ±5 minutes, and the RSA signature checks out
 * against the WeChat Pay public key. Anything else is a plain `false`.
 */
export async function verifyNotify(
  publicKey: CryptoKey,
  expectedSerial: string,
  headers: NotifyHeaders,
  body: string,
  nowSeconds: number,
): Promise<boolean> {
  const { signature, timestamp, nonce, serial } = headers;
  if (!signature || !timestamp || !nonce || !serial) return false;
  if (serial !== expectedSerial) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > NOTIFY_TOLERANCE_SECONDS) return false;
  return rsaSha256Verify(publicKey, notifySigningMessage(timestamp, nonce, body), signature);
}

export interface EncryptedResource {
  algorithm?: string;
  ciphertext: string;
  nonce: string;
  associated_data?: string;
}

export interface NotifyEnvelope {
  id?: string;
  event_type?: string;
  resource_type?: string;
  resource: EncryptedResource;
}

export function parseNotifyEnvelope(body: string): NotifyEnvelope | null {
  try {
    const v = JSON.parse(body) as NotifyEnvelope;
    const r = v?.resource;
    if (!r || typeof r.ciphertext !== 'string' || typeof r.nonce !== 'string') return null;
    if (r.algorithm !== undefined && r.algorithm !== 'AEAD_AES_256_GCM') return null;
    return v;
  } catch {
    return null;
  }
}

/** AES-256-GCM decrypt a notification resource with the 32-byte APIv3 key. */
export async function decryptResource(
  apiV3Key: string,
  resource: EncryptedResource,
): Promise<string> {
  const keyBytes = new TextEncoder().encode(apiV3Key);
  if (keyBytes.length !== 32) throw new Error('The APIv3 key must be exactly 32 bytes.');
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'decrypt',
  ]);
  const iv = new TextEncoder().encode(resource.nonce);
  const aad = new TextEncoder().encode(resource.associated_data ?? '');
  const params: AesGcmParams = { name: 'AES-GCM', iv, tagLength: 128 };
  if (aad.length > 0) params.additionalData = aad;
  // WeChat appends the 16-byte tag to the ciphertext — the layout Web Crypto expects.
  const plain = await crypto.subtle.decrypt(params, key, base64ToBytes(resource.ciphertext));
  return new TextDecoder().decode(plain);
}

/** RFC 3339 with the +08:00 offset WeChat documents for `time_expire`. */
export function rfc3339Beijing(date: Date): string {
  const beijing = new Date(date.getTime() + 8 * 3600 * 1000);
  return `${beijing.toISOString().slice(0, 19)}+08:00`;
}

export interface NativeOrderInput {
  appid: string;
  mchid: string;
  description: string;
  outTradeNo: string;
  notifyUrl: string;
  /** CNY fen (integer minor units). */
  amountFen: number;
  expiresAt: Date;
}

export function buildNativeBody(i: NativeOrderInput): Record<string, unknown> {
  return {
    appid: i.appid,
    mchid: i.mchid,
    description: i.description.slice(0, 120),
    out_trade_no: i.outTradeNo,
    time_expire: rfc3339Beijing(i.expiresAt),
    notify_url: i.notifyUrl,
    amount: { total: i.amountFen, currency: 'CNY' },
  };
}

export function buildH5Body(
  i: NativeOrderInput & { payerClientIp: string },
): Record<string, unknown> {
  return {
    ...buildNativeBody(i),
    scene_info: { payer_client_ip: i.payerClientIp, h5_info: { type: 'Wap' } },
  };
}

/** The H5 jump URL, with the post-payment landing page appended as WeChat documents. */
export function h5RedirectUrl(h5Url: string, redirectUrl: string): string {
  const sep = h5Url.includes('?') ? '&' : '?';
  return `${h5Url}${sep}redirect_url=${encodeURIComponent(redirectUrl)}`;
}

export type TransactionVerdict =
  | { status: 'paid'; transactionId: string | null }
  | { status: 'unpaid'; state: string }
  | { status: 'mismatch' };

/**
 * Decide what a transaction object (a query reply, or a decrypted notification
 * resource) means for the order we expect. `SUCCESS` AND the right merchant,
 * order number, currency and amount — all four — or it is not a payment of ours.
 */
export function evaluateTransaction(
  txn: Record<string, unknown>,
  expected: { outTradeNo: string; amountFen: number; mchid: string; appid?: string },
): TransactionVerdict {
  const state = String(txn.trade_state ?? '');
  if (state !== 'SUCCESS') return { status: 'unpaid', state };
  const amount = (txn.amount ?? {}) as { total?: unknown; currency?: unknown; payer_total?: unknown };
  const total = amount.total;
  if (
    txn.out_trade_no !== expected.outTradeNo ||
    txn.mchid !== expected.mchid ||
    (expected.appid !== undefined && txn.appid !== undefined && txn.appid !== expected.appid) ||
    amount.currency !== 'CNY' ||
    typeof total !== 'number' ||
    total !== expected.amountFen
  ) {
    return { status: 'mismatch' };
  }
  return {
    status: 'paid',
    transactionId: typeof txn.transaction_id === 'string' ? txn.transaction_id : null,
  };
}

export interface ProbeResult {
  ok: boolean;
  message: string;
}

/**
 * Read the reply to a query for a deliberately-unknown merchant order number as a
 * credentials check. HTTP 404 `ORDER_NOT_EXIST` means WeChat authenticated our
 * request signature and merchant; anything about signatures or merchant is a
 * credentials problem. Never echoes a value.
 */
export function interpretWechatProbe(
  status: number,
  json: Record<string, unknown> | null,
  verified = false,
): ProbeResult {
  const code = typeof json?.code === 'string' ? json.code : '';
  if ((status === 404 && code === 'ORDER_NOT_EXIST') || status === 200) {
    // The merchant side is fine. Whether the reply verifies proves the other half:
    // that the pasted WeChat Pay public key AND its key id are the ones WeChat signs with.
    // (The APIv3 key cannot be proven by a query; it is only used to decrypt notifications.)
    return verified
      ? {
          ok: true,
          message:
            'Connected: WeChat Pay accepted the merchant ID and request signature, and its reply verified against your WeChat Pay public key and key ID.',
        }
      : {
          ok: false,
          message:
            "WeChat Pay accepted the request, but its reply's signature does not match your WeChat Pay public key / key ID. Check that the public key and its PUB_KEY_ID_… belong together and are the ones shown in the merchant platform.",
        };
  }
  if (status === 401 || /SIGN|CERT|NO_AUTH/.test(code)) {
    return {
      ok: false,
      message:
        'WeChat Pay rejected the request signature. Check the merchant private key, the certificate serial number and the merchant ID.',
    };
  }
  if (/MCH|APPID/.test(code)) {
    return { ok: false, message: `WeChat Pay does not recognise the merchant ID or AppID (${code}).` };
  }
  return { ok: false, message: `WeChat Pay returned an error (${status}${code ? ` ${code}` : ''}).` };
}
