import { rsaSha256Sign, rsaSha256Verify } from '../crypto/rsa';
import { decimalStringToMinor } from '../money';

/**
 * Alipay Open Platform (RSA2 / SHA256withRSA) — pure request building and
 * signature checking. No network, no runtime bindings.
 */

export type AlipayEnv = 'sandbox' | 'live';

export const ALIPAY_GATEWAYS: Record<AlipayEnv, string> = {
  sandbox: 'https://openapi-sandbox.dl.alipaydev.com/gateway.do',
  live: 'https://openapi.alipay.com/gateway.do',
};

/** Alipay's `timestamp` is Beijing time (UTC+8): `yyyy-MM-dd HH:mm:ss`. */
export function alipayTimestamp(now: Date): string {
  const beijing = new Date(now.getTime() + 8 * 3600 * 1000);
  return beijing.toISOString().slice(0, 19).replace('T', ' ');
}

type Params = Record<string, string | undefined | null>;

/**
 * The string Alipay signs: every non-empty parameter except `sign` (and, when
 * verifying a notification, `sign_type`), sorted by name, joined `k=v&k=v` with
 * the RAW (URL-decoded) values.
 */
export function signingString(params: Params, opts: { excludeSignType?: boolean } = {}): string {
  return Object.keys(params)
    .filter((k) => k !== 'sign' && !(opts.excludeSignType && k === 'sign_type'))
    .filter((k) => params[k] != null && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

export interface GatewayRequest {
  appId: string;
  /** e.g. `alipay.trade.page.pay` */
  method: string;
  bizContent: Record<string, unknown>;
  timestamp: string;
  notifyUrl?: string;
  returnUrl?: string;
}

/** Common + business parameters, unsigned. */
export function buildGatewayParams(req: GatewayRequest): Record<string, string> {
  const params: Record<string, string> = {
    app_id: req.appId,
    method: req.method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: req.timestamp,
    version: '1.0',
    biz_content: JSON.stringify(req.bizContent),
  };
  if (req.notifyUrl) params.notify_url = req.notifyUrl;
  if (req.returnUrl) params.return_url = req.returnUrl;
  return params;
}

export async function signGatewayParams(
  key: CryptoKey,
  params: Record<string, string>,
): Promise<Record<string, string>> {
  return { ...params, sign: await rsaSha256Sign(key, signingString(params)) };
}

/** `gateway?k=v&...` with percent-encoded values (spaces as %20). */
export function buildGatewayUrl(gateway: string, signed: Record<string, string>): string {
  const qs = Object.entries(signed)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return `${gateway}?${qs}`;
}

/** `application/x-www-form-urlencoded` body for server-to-server calls (query, refund). */
export function buildGatewayForm(signed: Record<string, string>): string {
  return new URLSearchParams(signed).toString();
}

export const ALIPAY_PRODUCT_CODES = {
  page: 'FAST_INSTANT_TRADE_PAY',
  wap: 'QUICK_WAP_WAY',
} as const;

export interface PayBizInput {
  outTradeNo: string;
  /** Decimal CNY string, e.g. "12.30". */
  totalAmount: string;
  subject: string;
  mobile: boolean;
  /**
   * When the payment window closes (`time_expire`, Beijing time). Absolute on purpose:
   * the relative `timeout_express` counts from whenever Alipay first sees the buyer, so
   * a buyer who opens the link late could pay AFTER our hold on the stock had expired.
   */
  expireAt: Date;
  quitUrl?: string;
}

/**
 * Alipay rejects subjects containing `/ = &` and similar (and it is shown to the
 * buyer, so no control characters either). Replace them with spaces, collapse runs,
 * and cap the length (the documented limit is 256 bytes; stay far under it).
 */
export function alipaySubject(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\/=&%?#\\"'<>^|;:+@$*!~`{}[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'Order').slice(0, 64);
}

export function buildPayBiz(input: PayBizInput): Record<string, unknown> {
  return {
    out_trade_no: input.outTradeNo,
    total_amount: input.totalAmount,
    subject: alipaySubject(input.subject),
    product_code: input.mobile ? ALIPAY_PRODUCT_CODES.wap : ALIPAY_PRODUCT_CODES.page,
    time_expire: alipayTimestamp(input.expireAt),
    ...(input.mobile && input.quitUrl ? { quit_url: input.quitUrl } : {}),
  };
}

export const alipayPayMethod = (mobile: boolean): string =>
  mobile ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay';

/** Form-encoded notification body → plain record. */
export function parseNotifyBody(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(body)) out[k] = v;
  return out;
}

/**
 * Verify an asynchronous notification (or any params-style signed payload): RSA2
 * only, signature over every param except `sign`/`sign_type`.
 */
export async function verifyNotifySignature(
  publicKey: CryptoKey,
  params: Record<string, string>,
): Promise<boolean> {
  if (!params.sign || params.sign_type !== 'RSA2') return false;
  return rsaSha256Verify(publicKey, signingString(params, { excludeSignType: true }), params.sign);
}

/**
 * The raw JSON text of one top-level object member. Alipay signs the exact bytes
 * of `alipay_trade_query_response` as sent, so re-serializing a parsed object
 * would break the signature (key order, escapes, spacing).
 */
export function extractResponseNode(raw: string, node: string): string | null {
  const needle = `"${node}"`;
  let i = raw.indexOf(needle);
  if (i < 0) return null;
  i += needle.length;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== ':') return null;
  i++;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== '{') return null;
  const start = i;
  let depth = 0;
  let inString = false;
  for (; i < raw.length; i++) {
    const c = raw[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

export interface ParsedGatewayResponse {
  /** The response body (`alipay_*_response`, or `error_response`). */
  body: Record<string, unknown>;
  /** True only when a signature was present AND verified against the Alipay public key. */
  verified: boolean;
  /** Alipay omitted the signature (it does for some error responses). */
  unsigned: boolean;
}

/** Parse + verify a synchronous gateway response for `method`. Null when it is not a gateway reply. */
export async function parseGatewayResponse(
  publicKey: CryptoKey,
  raw: string,
  method: string,
): Promise<ParsedGatewayResponse | null> {
  let top: Record<string, unknown>;
  try {
    top = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const node = `${method.replace(/\./g, '_')}_response`;
  const key = node in top ? node : 'error_response' in top ? 'error_response' : null;
  if (!key) return null;
  const body = top[key];
  if (!body || typeof body !== 'object') return null;
  const sign = typeof top.sign === 'string' ? top.sign : null;
  if (!sign) return { body: body as Record<string, unknown>, verified: false, unsigned: true };
  const rawNode = extractResponseNode(raw, key);
  const verified = rawNode ? await rsaSha256Verify(publicKey, rawNode, sign) : false;
  return { body: body as Record<string, unknown>, verified, unsigned: false };
}

export type TradeVerdict =
  | { status: 'paid'; tradeNo: string | null }
  | { status: 'unpaid' }
  | { status: 'not_found' }
  | { status: 'mismatch' }
  | { status: 'error'; code: string };

/** Decide what an `alipay.trade.query` reply means for the order we expect. */
export function evaluateTradeQuery(
  body: Record<string, unknown>,
  expected: { outTradeNo: string; amountMinor: number },
): TradeVerdict {
  const code = String(body.code ?? '');
  if (code !== '10000') {
    if (String(body.sub_code ?? '') === 'ACQ.TRADE_NOT_EXIST') return { status: 'not_found' };
    return { status: 'error', code: code || 'unknown' };
  }
  const tradeStatus = String(body.trade_status ?? '');
  if (tradeStatus !== 'TRADE_SUCCESS' && tradeStatus !== 'TRADE_FINISHED') {
    return { status: 'unpaid' };
  }
  // Alipay Open Platform direct mode only settles CNY; the response carries no
  // currency field, so the amount is compared in CNY minor units (fen).
  if (
    body.out_trade_no !== expected.outTradeNo ||
    decimalStringToMinor(body.total_amount, 'CNY') !== expected.amountMinor
  ) {
    return { status: 'mismatch' };
  }
  return { status: 'paid', tradeNo: typeof body.trade_no === 'string' ? body.trade_no : null };
}

export interface ProbeResult {
  ok: boolean;
  message: string;
}

/**
 * Read the reply to a deliberately-unknown `alipay.trade.query` as a credentials
 * check. A signed "trade does not exist" proves the app id, the application
 * private key (Alipay accepted our signature) AND the Alipay public key (we
 * verified theirs). Messages name the setting to fix and never echo a value.
 */
export function interpretAlipayProbe(parsed: ParsedGatewayResponse): ProbeResult {
  const code = String(parsed.body.code ?? '');
  const sub = String(parsed.body.sub_code ?? '');
  if (!parsed.unsigned && !parsed.verified) {
    return {
      ok: false,
      message:
        "Alipay replied, but the reply's signature does not match the Alipay public key. Paste the Alipay public key (not your application public key) for this environment.",
    };
  }
  if (sub === 'ACQ.TRADE_NOT_EXIST' || code === '10000') {
    return parsed.verified
      ? { ok: true, message: 'Connected: Alipay accepted the app ID and signature, and its reply verified.' }
      : { ok: false, message: 'Alipay answered without a signature, so the Alipay public key could not be checked.' };
  }
  if (/invalid-app-id|app_id/i.test(sub) || code === '40001') {
    return { ok: false, message: 'Alipay does not recognise this app ID — check it, and that the environment (sandbox or live) matches.' };
  }
  if (/signature|sign/i.test(sub) || code === '40002') {
    return {
      ok: false,
      message:
        'Alipay rejected the request signature. Check the application private key, and that its matching public key is uploaded in the Alipay console.',
    };
  }
  return { ok: false, message: `Alipay returned an error (${code || 'unknown'}${sub ? ` ${sub}` : ''}).` };
}
