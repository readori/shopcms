import { KeyFormatError, privateKeyToPkcs8, publicKeyToSpki } from './crypto/rsa';

/**
 * Sanity-check a pasted payment credential BEFORE it is encrypted and stored, so a
 * wrong paste fails on Save instead of on the first customer's payment. Returns a
 * short message about what is wrong (never the value), or null when it is fine.
 */
export function validatePaymentSecret(name: string, value: string): string | null {
  const v = value.trim();
  try {
    switch (name) {
      case 'alipay_private_key':
      case 'wechat_private_key':
        privateKeyToPkcs8(v);
        return null;
      case 'alipay_public_key':
      case 'wechat_platform_public_key':
        publicKeyToSpki(v);
        return null;
      case 'wechat_apiv3_key':
        return new TextEncoder().encode(v).length === 32
          ? null
          : 'The APIv3 key must be exactly 32 characters.';
      case 'wechat_platform_public_key_id':
        return /^PUB_KEY_ID_[0-9A-Za-z]+$/.test(v)
          ? null
          : 'The WeChat Pay public key ID looks like PUB_KEY_ID_0123…';
      case 'wechat_mchid':
        return /^\d{6,12}$/.test(v) ? null : 'The merchant ID is digits only.';
      case 'wechat_appid':
        return /^[A-Za-z0-9_-]{6,40}$/.test(v) ? null : 'The AppID is letters and digits only.';
      case 'wechat_serial_no':
        return /^[0-9A-Fa-f]{8,64}$/.test(v) ? null : 'The certificate serial number is hexadecimal.';
      case 'alipay_app_id':
        return /^\d{8,20}$/.test(v) ? null : 'The Alipay app ID is digits only.';
      case 'paypal_client_id':
      case 'paypal_client_secret':
      case 'paypal_webhook_id':
        return /^[A-Za-z0-9_-]{6,200}$/.test(v) ? null : 'That value contains characters PayPal never uses.';
      default:
        return null;
    }
  } catch (err) {
    return err instanceof KeyFormatError ? err.message : 'That key could not be read.';
  }
}

const FIELD_LABELS: Record<string, string> = {
  alipay_private_key: 'Application private key',
  alipay_public_key: 'Alipay public key',
  wechat_private_key: 'Merchant private key',
  wechat_platform_public_key: 'WeChat Pay public key',
  wechat_apiv3_key: 'APIv3 key',
  wechat_platform_public_key_id: 'Public key ID',
  wechat_mchid: 'Merchant ID',
  wechat_appid: 'AppID',
  wechat_serial_no: 'Certificate serial number',
  alipay_app_id: 'App ID',
  paypal_client_id: 'Client ID',
  paypal_client_secret: 'Client secret',
  paypal_webhook_id: 'Webhook ID',
};

/** Validate every supplied (non-blank) value; first problem wins, labelled by field. */
export function firstSecretProblem(values: Record<string, string>): string | null {
  for (const [name, value] of Object.entries(values)) {
    if (!value.trim()) continue;
    const problem = validatePaymentSecret(name, value);
    if (problem) return `${FIELD_LABELS[name] ?? name}: ${problem}`;
  }
  return null;
}
