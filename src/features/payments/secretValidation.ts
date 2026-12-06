import { KeyFormatError, importRsaPrivateKey, importRsaPublicKey } from './crypto/rsa';

const CERT_MESSAGE = (what: string) =>
  `That is a certificate, not a ${what}. Paste the key itself (-----BEGIN ${what === 'private key' ? 'PRIVATE KEY' : 'PUBLIC KEY'}-----).`;

/**
 * Sanity-check a pasted payment credential BEFORE it is encrypted and stored, so a
 * wrong paste fails on Save instead of on the first customer's payment. Returns a
 * short message about what is wrong (never the value), or null when it is fine.
 */
export async function validatePaymentSecret(name: string, value: string): Promise<string | null> {
  const v = value.trim();
  try {
    switch (name) {
      case 'alipay_private_key':
      case 'wechat_private_key':
        // Actually import it (PKCS#8 after the PKCS#1 wrap): a well-formed header around
        // garbage, or a key Web Crypto refuses, must fail here and not on the first sale.
        if (/BEGIN CERTIFICATE/.test(v)) return CERT_MESSAGE('private key');
        await importRsaPrivateKey(v);
        return null;
      case 'alipay_public_key':
      case 'wechat_platform_public_key':
        if (/BEGIN CERTIFICATE/.test(v)) return CERT_MESSAGE('public key');
        await importRsaPublicKey(v);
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
    if (err instanceof KeyFormatError) return err.message;
    return name.endsWith('private_key')
      ? 'That is not a usable RSA private key. Paste the PEM exactly as downloaded (PKCS#8 or PKCS#1), not a certificate.'
      : 'That is not a usable RSA public key. Paste the PEM exactly as shown (SPKI or PKCS#1), not a certificate.';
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
export async function firstSecretProblem(values: Record<string, string>): Promise<string | null> {
  for (const [name, value] of Object.entries(values)) {
    if (!value.trim()) continue;
    const problem = await validatePaymentSecret(name, value);
    if (problem) return `${FIELD_LABELS[name] ?? name}: ${problem}`;
  }
  return null;
}
