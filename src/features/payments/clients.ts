import type { D1Database } from '@cloudflare/workers-types';
import type { StoreSettings } from '../settings/db';
import { getSecret, type SecretName } from '../secrets/store';
import { createPayPalClient, type PayPalClient } from './paypal/client';
import { createAlipayClient, type AlipayClient } from './alipay/client';
import { createWechatPayClient, type WechatPayClient } from './wechatpay/client';

/**
 * Build provider API clients from the admin-configured credentials (encrypted
 * vault + runtime settings). Shared by the payment factory and the admin
 * "Test connection" action so both read credentials the same way. Throws
 * (without echoing any value) when a required credential is absent.
 */
async function need(db: D1Database, names: SecretName[], label: string): Promise<string[]> {
  const values = await Promise.all(names.map((n) => getSecret(db, n)));
  if (values.some((v) => !v)) throw new Error(`${label} is not fully configured.`);
  return values as string[];
}

export async function loadPayPal(
  db: D1Database,
  settings: StoreSettings,
): Promise<{ client: PayPalClient; webhookId: string | null }> {
  const [clientId, clientSecret] = await need(
    db,
    ['paypal_client_id', 'paypal_client_secret'],
    'PayPal',
  );
  return {
    client: createPayPalClient({ clientId, clientSecret, mode: settings.paypalMode }),
    webhookId: await getSecret(db, 'paypal_webhook_id'),
  };
}

export async function loadAlipay(
  db: D1Database,
  settings: StoreSettings,
): Promise<{ client: AlipayClient; appId: string }> {
  const [appId, privateKey, publicKey] = await need(
    db,
    ['alipay_app_id', 'alipay_private_key', 'alipay_public_key'],
    'Alipay',
  );
  return {
    client: createAlipayClient({ appId, privateKey, publicKey, env: settings.alipayEnv }),
    appId,
  };
}

export async function loadWechatPay(
  db: D1Database,
): Promise<{ client: WechatPayClient; mchid: string }> {
  const [mchid, appid, serialNo, privateKey, apiV3Key, platformPublicKey, platformPublicKeyId] =
    await need(
      db,
      [
        'wechat_mchid',
        'wechat_appid',
        'wechat_serial_no',
        'wechat_private_key',
        'wechat_apiv3_key',
        'wechat_platform_public_key',
        'wechat_platform_public_key_id',
      ],
      'WeChat Pay',
    );
  return {
    client: createWechatPayClient({
      mchid,
      appid,
      serialNo,
      privateKey,
      apiV3Key,
      platformPublicKey,
      platformPublicKeyId,
    }),
    mchid,
  };
}
