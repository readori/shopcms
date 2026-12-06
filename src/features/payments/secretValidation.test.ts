import { beforeAll, describe, expect, it } from 'vitest';
import { firstSecretProblem, validatePaymentSecret } from './secretValidation';
import { generateTestKeyPair, toPem } from './crypto/testing';

let pkcs1 = '';
let pkcs8 = '';
let spki = '';
let ecPrivate = '';
let ecPublic = '';
beforeAll(async () => {
  const pair = await generateTestKeyPair();
  pkcs1 = pair.pkcs1Pem;
  pkcs8 = pair.pkcs8Pem;
  spki = pair.spkiPem;
  const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  ecPrivate = toPem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', ec.privateKey)));
  ecPublic = toPem('PUBLIC KEY', new Uint8Array(await crypto.subtle.exportKey('spki', ec.publicKey)));
});

describe('validatePaymentSecret', () => {
  it('accepts RSA keys in every supported shape', async () => {
    expect(await validatePaymentSecret('alipay_private_key', pkcs1)).toBeNull();
    expect(await validatePaymentSecret('alipay_private_key', pkcs8)).toBeNull();
    expect(await validatePaymentSecret('wechat_private_key', pkcs8)).toBeNull();
    expect(await validatePaymentSecret('alipay_public_key', spki)).toBeNull();
    expect(await validatePaymentSecret('wechat_platform_public_key', spki)).toBeNull();
  });
  it('rejects a swapped or malformed key without echoing it', async () => {
    expect(await validatePaymentSecret('alipay_private_key', spki)).toMatch(/PKCS#8 or PKCS#1/);
    expect(await validatePaymentSecret('alipay_public_key', pkcs8)).toMatch(/SPKI or PKCS#1/);
    expect(await validatePaymentSecret('alipay_private_key', 'hello world')).not.toBeNull();
  });
  it('checks the APIv3 key length in bytes', async () => {
    expect(await validatePaymentSecret('wechat_apiv3_key', 'x'.repeat(32))).toBeNull();
    expect(await validatePaymentSecret('wechat_apiv3_key', 'x'.repeat(31))).toMatch(/32/);
  });
  it('checks identifier shapes', async () => {
    expect(await validatePaymentSecret('wechat_platform_public_key_id', 'PUB_KEY_ID_0114')).toBeNull();
    expect(await validatePaymentSecret('wechat_platform_public_key_id', 'abc')).not.toBeNull();
    expect(await validatePaymentSecret('wechat_mchid', '1900000001')).toBeNull();
    expect(await validatePaymentSecret('wechat_mchid', 'abc')).not.toBeNull();
    expect(await validatePaymentSecret('alipay_app_id', '2021000000000000')).toBeNull();
    expect(await validatePaymentSecret('paypal_client_id', 'has space')).not.toBeNull();
    expect(await validatePaymentSecret('opennode_api_key', 'anything')).toBeNull();
  });
});

describe('validatePaymentSecret imports the key for real', () => {
  it('rejects a well-formed key of the wrong algorithm (Web Crypto refuses it)', async () => {
    expect(await validatePaymentSecret('alipay_private_key', ecPrivate)).toMatch(/usable RSA private key|PKCS#8/);
    expect(await validatePaymentSecret('alipay_public_key', ecPublic)).toMatch(/usable RSA public key|SPKI/);
  });
  it('rejects a certificate with a clear message, for either key kind', async () => {
    const cert = toPem('CERTIFICATE', new Uint8Array([48, 3, 2, 1, 1]));
    expect(await validatePaymentSecret('alipay_public_key', cert)).toMatch(/certificate, not a public key/);
    expect(await validatePaymentSecret('wechat_private_key', cert)).toMatch(/certificate, not a private key/);
  });
  it('rejects garbage', async () => {
    expect(await validatePaymentSecret('wechat_platform_public_key', 'AAAA')).not.toBeNull();
  });
});

describe('firstSecretProblem', () => {
  it('skips blanks (keep stored) and labels the first bad field', async () => {
    expect(await firstSecretProblem({ alipay_app_id: '', alipay_private_key: '' })).toBeNull();
    expect(await firstSecretProblem({ alipay_app_id: 'abc', alipay_private_key: pkcs8 })).toMatch(/^App ID:/);
  });
});
