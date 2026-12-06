import { beforeAll, describe, expect, it } from 'vitest';
import { firstSecretProblem, validatePaymentSecret } from './secretValidation';
import { generateTestKeyPair } from './crypto/testing';

let pkcs1 = '';
let pkcs8 = '';
let spki = '';
beforeAll(async () => {
  const pair = await generateTestKeyPair();
  pkcs1 = pair.pkcs1Pem;
  pkcs8 = pair.pkcs8Pem;
  spki = pair.spkiPem;
});

describe('validatePaymentSecret', () => {
  it('accepts RSA keys in every supported shape', () => {
    expect(validatePaymentSecret('alipay_private_key', pkcs1)).toBeNull();
    expect(validatePaymentSecret('alipay_private_key', pkcs8)).toBeNull();
    expect(validatePaymentSecret('wechat_private_key', pkcs8)).toBeNull();
    expect(validatePaymentSecret('alipay_public_key', spki)).toBeNull();
    expect(validatePaymentSecret('wechat_platform_public_key', spki)).toBeNull();
  });
  it('rejects a swapped or malformed key without echoing it', () => {
    expect(validatePaymentSecret('alipay_private_key', spki)).toMatch(/PKCS#8 or PKCS#1/);
    expect(validatePaymentSecret('alipay_public_key', pkcs8)).toMatch(/SPKI or PKCS#1/);
    expect(validatePaymentSecret('alipay_private_key', 'hello world')).not.toBeNull();
  });
  it('checks the APIv3 key length in bytes', () => {
    expect(validatePaymentSecret('wechat_apiv3_key', 'x'.repeat(32))).toBeNull();
    expect(validatePaymentSecret('wechat_apiv3_key', 'x'.repeat(31))).toMatch(/32/);
  });
  it('checks identifier shapes', () => {
    expect(validatePaymentSecret('wechat_platform_public_key_id', 'PUB_KEY_ID_0114')).toBeNull();
    expect(validatePaymentSecret('wechat_platform_public_key_id', 'abc')).not.toBeNull();
    expect(validatePaymentSecret('wechat_mchid', '1900000001')).toBeNull();
    expect(validatePaymentSecret('wechat_mchid', 'abc')).not.toBeNull();
    expect(validatePaymentSecret('alipay_app_id', '2021000000000000')).toBeNull();
    expect(validatePaymentSecret('paypal_client_id', 'has space')).not.toBeNull();
    expect(validatePaymentSecret('opennode_api_key', 'anything')).toBeNull();
  });
});

describe('firstSecretProblem', () => {
  it('skips blanks (keep stored) and labels the first bad field', () => {
    expect(firstSecretProblem({ alipay_app_id: '', alipay_private_key: '' })).toBeNull();
    expect(firstSecretProblem({ alipay_app_id: 'abc', alipay_private_key: pkcs8 })).toMatch(/^App ID:/);
  });
});
