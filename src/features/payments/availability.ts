import type { StoreSettings } from '../settings/db';
import type { PaymentMethod } from './methods';
import {
  PAYPAL_CURRENCIES,
  STRIPE_ALIPAY_CURRENCIES,
  STRIPE_WECHATPAY_CURRENCIES,
} from './money';

/**
 * Whether a rail can take a payment right now, and when it cannot, WHY — in the
 * owner's words, for the admin card. Pure: the factory in `./index.ts` supplies the
 * store currency and vault state. A rail is available iff its credentials are all
 * present and the store currency is one it can charge.
 */
export interface MethodAvailability {
  available: boolean;
  reason?: string;
}

type AvailabilitySettings = Pick<
  StoreSettings,
  | 'configuredSecrets'
  | 'lightningBackend'
  | 'lnbitsUrl'
  | 'phoenixdUrl'
  | 'alipayMode'
  | 'wechatpayMode'
>;

const CHOOSE_MODE = 'Choose how to take payments (through Stripe, or direct) and save';
const ok: MethodAvailability = { available: true };
const no = (reason: string): MethodAvailability => ({ available: false, reason });

export function methodAvailability(
  method: PaymentMethod,
  settings: AvailabilitySettings,
  vault: boolean,
  currency: string,
): MethodAvailability {
  const cur = currency.toUpperCase();
  const has = (name: string) => vault && settings.configuredSecrets.includes(name);
  const missing = (names: string[], label: string): MethodAvailability | null => {
    const absent = names.filter((n) => !has(n));
    return absent.length ? no(`${label}: add ${absent.map(prettySecret).join(', ')}`) : null;
  };
  const stripeReady = () =>
    missing(['stripe_secret_key', 'stripe_webhook_secret'], 'Stripe is not configured');

  switch (method) {
    case 'demo':
      return ok;
    case 'stripe':
      return stripeReady() ?? ok;
    case 'opennode':
      return missing(['opennode_api_key'], 'OpenNode is not configured') ?? ok;
    case 'lightning': {
      if (settings.lightningBackend === 'lnbits') {
        return !settings.lnbitsUrl || !has('lnbits_api_key')
          ? no('Lightning: set the LNbits URL and key')
          : ok;
      }
      return !settings.phoenixdUrl || !has('phoenixd_password')
        ? no('Lightning: set the phoenixd URL and password')
        : ok;
    }
    case 'paypal':
      return (
        missing(['paypal_client_id', 'paypal_client_secret'], 'PayPal is not configured') ??
        (PAYPAL_CURRENCIES.has(cur)
          ? ok
          : no(`PayPal does not support ${cur}; change the store currency or use another method`))
      );
    case 'alipay':
      if (settings.alipayMode == null) return no(CHOOSE_MODE);
      if (settings.alipayMode === 'stripe') {
        return (
          stripeReady() ??
          (STRIPE_ALIPAY_CURRENCIES.has(cur)
            ? ok
            : no(`Alipay through Stripe does not support ${cur}`))
        );
      }
      return cur !== 'CNY'
        ? no('Alipay direct requires a CNY store — switch to Stripe mode, or change the store currency')
        : (missing(
            ['alipay_app_id', 'alipay_private_key', 'alipay_public_key'],
            'Alipay direct is not configured',
          ) ?? ok);
    case 'wechatpay':
      if (settings.wechatpayMode == null) return no(CHOOSE_MODE);
      if (settings.wechatpayMode === 'stripe') {
        return (
          stripeReady() ??
          (STRIPE_WECHATPAY_CURRENCIES.has(cur)
            ? ok
            : no(`WeChat Pay through Stripe does not support ${cur}`))
        );
      }
      return cur !== 'CNY'
        ? no('WeChat Pay direct requires a CNY store — switch to Stripe mode, or change the store currency')
        : (missing(
            [
              'wechat_mchid',
              'wechat_appid',
              'wechat_serial_no',
              'wechat_private_key',
              'wechat_apiv3_key',
              'wechat_platform_public_key',
              'wechat_platform_public_key_id',
            ],
            'WeChat Pay direct is not configured',
          ) ?? ok);
  }
}

const SECRET_LABELS: Record<string, string> = {
  stripe_secret_key: 'Stripe secret key',
  stripe_webhook_secret: 'Stripe webhook secret',
  opennode_api_key: 'OpenNode API key',
  paypal_client_id: 'PayPal client ID',
  paypal_client_secret: 'PayPal client secret',
  paypal_webhook_id: 'PayPal webhook ID',
  alipay_app_id: 'Alipay app ID',
  alipay_private_key: 'application private key',
  alipay_public_key: 'Alipay public key',
  wechat_mchid: 'merchant ID',
  wechat_appid: 'AppID',
  wechat_serial_no: 'certificate serial number',
  wechat_private_key: 'merchant private key',
  wechat_apiv3_key: 'APIv3 key',
  wechat_platform_public_key: 'WeChat Pay public key',
  wechat_platform_public_key_id: 'WeChat Pay public key ID',
};

export const prettySecret = (name: string): string => SECRET_LABELS[name] ?? name;
