/**
 * Test-only helpers: generate throwaway RSA key pairs and produce every key
 * encoding the payment rails accept, using Web Crypto alone (unit tests must not
 * depend on Node-only modules, and no key material may live in the repository).
 * Nothing in the app imports this file.
 */
import { bytesToBase64 } from './rsa';

export function toPem(label: string, der: Uint8Array): string {
  const b64 = bytesToBase64(der);
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

export interface TestKeyPair {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  pkcs8Pem: string;
  /** The same private key as a PKCS#1 `RSA PRIVATE KEY` PEM. */
  pkcs1Pem: string;
  spkiPem: string;
  /** The same public key as a PKCS#1 `RSA PUBLIC KEY` PEM. */
  pkcs1PubPem: string;
}

/** A 2048-bit RSA key pair (PKCS#8 header is 26 bytes, SPKI header 24, for this size). */
export async function generateTestKeyPair(): Promise<TestKeyPair> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    pkcs8Pem: toPem('PRIVATE KEY', pkcs8),
    pkcs1Pem: toPem('RSA PRIVATE KEY', pkcs8.slice(26)),
    spkiPem: toPem('PUBLIC KEY', spki),
    pkcs1PubPem: toPem('RSA PUBLIC KEY', spki.slice(24)),
  };
}

/** Independent RSA-SHA256 signing (not via the code under test). */
export async function referenceSign(key: CryptoKey, message: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(message),
  );
  return bytesToBase64(new Uint8Array(sig));
}

/** Independent RSA-SHA256 verification (not via the code under test). */
export async function referenceVerify(
  key: CryptoKey,
  message: string,
  signatureBase64: string,
): Promise<boolean> {
  const bin = atob(signatureBase64);
  const sig = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) sig[i] = bin.charCodeAt(i);
  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    sig,
    new TextEncoder().encode(message),
  );
}

/** Independent AES-256-GCM encryption in WeChat's layout: base64(ciphertext || tag). */
export async function referenceEncryptGcm(
  key: string,
  nonce: string,
  aad: string,
  plain: string,
): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), 'AES-GCM', false, [
    'encrypt',
  ]);
  const params: AesGcmParams = { name: 'AES-GCM', iv: new TextEncoder().encode(nonce), tagLength: 128 };
  if (aad) params.additionalData = new TextEncoder().encode(aad);
  const out = await crypto.subtle.encrypt(params, k, new TextEncoder().encode(plain));
  return bytesToBase64(new Uint8Array(out));
}
