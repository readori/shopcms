import { importRsaPrivateKey, importRsaPublicKey } from '../crypto/rsa';
import { minorToDecimalString } from '../money';
import {
  ALIPAY_GATEWAYS,
  alipayPayMethod,
  alipayTimestamp,
  buildGatewayForm,
  buildGatewayParams,
  buildGatewayUrl,
  buildPayBiz,
  evaluateTradeQuery,
  parseGatewayResponse,
  signGatewayParams,
  verifyNotifySignature,
  type AlipayEnv,
  type ParsedGatewayResponse,
  type TradeVerdict,
} from './sign';

/**
 * Alipay Open Platform client on plain `fetch` — page/wap pay URL building,
 * `alipay.trade.query`, `alipay.trade.refund`, notification verification.
 * Takes its credentials as arguments (no vault, no bindings) so it is testable
 * with a stubbed `fetch`.
 */
export interface AlipayConfig {
  appId: string;
  /** Application private key, PKCS#8 or PKCS#1 PEM (or bare base64). */
  privateKey: string;
  /** Alipay public key (NOT the application public key), PEM or bare base64. */
  publicKey: string;
  env: AlipayEnv;
}

const TIMEOUT_MS = 10_000;

export function createAlipayClient(cfg: AlipayConfig, fetchImpl: typeof fetch = fetch) {
  const gateway = ALIPAY_GATEWAYS[cfg.env];
  let keys: Promise<{ priv: CryptoKey; pub: CryptoKey }> | null = null;
  const getKeys = () =>
    (keys ??= Promise.all([
      importRsaPrivateKey(cfg.privateKey),
      importRsaPublicKey(cfg.publicKey),
    ]).then(([priv, pub]) => ({ priv, pub })));

  async function call(method: string, bizContent: Record<string, unknown>): Promise<ParsedGatewayResponse> {
    const { priv, pub } = await getKeys();
    const signed = await signGatewayParams(
      priv,
      buildGatewayParams({
        appId: cfg.appId,
        method,
        bizContent,
        timestamp: alipayTimestamp(new Date()),
      }),
    );
    const res = await fetchImpl(gateway, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: buildGatewayForm(signed),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Alipay gateway HTTP ${res.status}`);
    }
    const parsed = await parseGatewayResponse(pub, await res.text(), method);
    if (!parsed) throw new Error('Alipay gateway returned an unrecognised response');
    return parsed;
  }

  return {
    /** The browser redirect that starts a payment: page.pay on desktop, wap.pay on mobile. */
    async buildPayUrl(input: {
      outTradeNo: string;
      amountMinor: number;
      subject: string;
      mobile: boolean;
      expireAt: Date;
      notifyUrl: string;
      returnUrl: string;
      quitUrl?: string;
    }): Promise<string> {
      const { priv } = await getKeys();
      const signed = await signGatewayParams(
        priv,
        buildGatewayParams({
          appId: cfg.appId,
          method: alipayPayMethod(input.mobile),
          notifyUrl: input.notifyUrl,
          returnUrl: input.returnUrl,
          timestamp: alipayTimestamp(new Date()),
          bizContent: buildPayBiz({
            outTradeNo: input.outTradeNo,
            totalAmount: minorToDecimalString(input.amountMinor, 'CNY'),
            subject: input.subject,
            mobile: input.mobile,
            expireAt: input.expireAt,
            quitUrl: input.quitUrl,
          }),
        }),
      );
      return buildGatewayUrl(gateway, signed);
    },

    /** Raw verified `alipay.trade.query` reply (used by the admin connection test too). */
    queryRaw(outTradeNo: string): Promise<ParsedGatewayResponse> {
      return call('alipay.trade.query', { out_trade_no: outTradeNo });
    },

    /** Ask Alipay whether `outTradeNo` is paid for exactly `amountMinor` CNY fen. */
    async queryTrade(outTradeNo: string, amountMinor: number): Promise<TradeVerdict> {
      const parsed = await call('alipay.trade.query', { out_trade_no: outTradeNo });
      // A reply we cannot authenticate is never evidence of payment.
      if (!parsed.verified) throw new Error('Alipay response signature could not be verified');
      return evaluateTradeQuery(parsed.body, { outTradeNo, amountMinor });
    },

    /** Full refund. `requestNo` makes a retry idempotent on Alipay's side. */
    async refund(outTradeNo: string, amountMinor: number, requestNo: string): Promise<void> {
      const parsed = await call('alipay.trade.refund', {
        out_trade_no: outTradeNo,
        refund_amount: minorToDecimalString(amountMinor, 'CNY'),
        out_request_no: requestNo,
        refund_reason: 'Refund',
      });
      if (!parsed.verified) throw new Error('Alipay response signature could not be verified');
      if (String(parsed.body.code) !== '10000') {
        throw new Error(
          `Alipay refund rejected (${String(parsed.body.sub_code ?? parsed.body.code ?? 'unknown')})`,
        );
      }
    },

    async verifyNotify(params: Record<string, string>): Promise<boolean> {
      const { pub } = await getKeys();
      return verifyNotifySignature(pub, params);
    },
  };
}

export type AlipayClient = ReturnType<typeof createAlipayClient>;
