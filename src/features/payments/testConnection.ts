import type { D1Database } from '@cloudflare/workers-types';
import type { StoreSettings } from '../settings/db';
import type { PaymentMethod } from './methods';
import { loadPayPal, loadAlipay, loadWechatPay } from './clients';
import { PayPalHttpError } from './paypal/client';
import { KeyFormatError } from './crypto/rsa';
import { interpretAlipayProbe } from './alipay/sign';
import { interpretWechatProbe } from './wechatpay/sign';

export interface ConnectionResult {
  ok: boolean;
  message: string;
}

/**
 * Admin "Test connection": ONE harmless authenticated call per rail, reported as
 * pass/fail with a message that says which setting to look at. Never creates an
 * order or moves money, and never echoes a credential or a provider response body.
 *
 *  - PayPal: fetch an OAuth access token.
 *  - Alipay (direct): `alipay.trade.query` for an order number that cannot exist —
 *    a signed "trade not found" proves the app ID, our private key and their
 *    public key; a signature error is a credentials problem.
 *  - WeChat Pay (direct): query a merchant order number that cannot exist —
 *    `ORDER_NOT_EXIST` proves the merchant ID and request signature.
 *  - Stripe-mode Alipay / WeChat Pay use the Stripe keys, tested with Stripe itself.
 */
export async function testRailConnection(
  db: D1Database,
  method: PaymentMethod,
  settings: StoreSettings,
): Promise<ConnectionResult> {
  try {
    switch (method) {
      case 'paypal': {
        const { client } = await loadPayPal(db, settings);
        await client.testAuth();
        return {
          ok: true,
          message: `Connected: PayPal issued an access token (${settings.paypalMode}).`,
        };
      }
      case 'alipay': {
        if (settings.alipayMode !== 'direct') return stripeNote('Alipay');
        const { client } = await loadAlipay(db, settings);
        return interpretAlipayProbe(await client.queryRaw(`probe${crypto.randomUUID().replace(/-/g, '')}`));
      }
      case 'wechatpay': {
        if (settings.wechatpayMode !== 'direct') return stripeNote('WeChat Pay');
        const { client } = await loadWechatPay(db);
        const r = await client.queryRaw(`probe${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`);
        return interpretWechatProbe(r.status, r.json, r.verified);
      }
      default:
        return { ok: false, message: 'This method has no connection test.' };
    }
  } catch (err) {
    return { ok: false, message: describeFailure(err, method) };
  }
}

const stripeNote = (label: string): ConnectionResult => ({
  ok: true,
  message: `${label} runs through your Stripe account in this mode — nothing to test here. Enable ${label} in the Stripe Dashboard → Payment methods.`,
});

/** A message safe to show: our own wording, never a raw provider or runtime string. */
function describeFailure(err: unknown, method: PaymentMethod): string {
  if (err instanceof KeyFormatError) return err.message;
  if (err instanceof PayPalHttpError) {
    return err.status === 401
      ? 'PayPal rejected the client ID / secret. Check them, and that Sandbox / Live matches where you created the app.'
      : `PayPal returned an error (HTTP ${err.status}).`;
  }
  const name = err instanceof Error ? err.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return `Timed out reaching ${method}. Try again in a moment.`;
  }
  if (err instanceof Error && /not fully configured/.test(err.message)) return err.message;
  return `Could not reach ${method}. Check the credentials and try again.`;
}
