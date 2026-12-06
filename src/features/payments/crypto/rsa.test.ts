import { beforeAll, describe, expect, it } from 'vitest';
import {
  importRsaPrivateKey,
  importRsaPublicKey,
  rsaSha256Sign,
  rsaSha256Verify,
  privateKeyToPkcs8,
  publicKeyToSpki,
  KeyFormatError,
  base64ToBytes,
  bytesToBase64,
} from './rsa';
import { generateTestKeyPair, referenceSign, referenceVerify, type TestKeyPair } from './testing';

// Keys are generated per test run — nothing secret lives in the repository.
let pair: TestKeyPair;
let other: TestKeyPair;
beforeAll(async () => {
  pair = await generateTestKeyPair();
  other = await generateTestKeyPair();
});

const bare = (pem: string) => pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
const message = 'app_id=2021000000000000&method=alipay.trade.query&timestamp=2026-01-02 03:04:05';

describe('private key formats', () => {
  const cases: Array<[string, (p: TestKeyPair) => string]> = [
    ['PKCS#8 PEM', (p) => p.pkcs8Pem],
    ['PKCS#1 PEM (needs the PKCS#8 wrapper)', (p) => p.pkcs1Pem],
    ['bare PKCS#8 base64', (p) => bare(p.pkcs8Pem)],
    ['bare PKCS#1 base64', (p) => bare(p.pkcs1Pem)],
    ['PEM pasted with literal \\n sequences', (p) => p.pkcs1Pem.trim().replace(/\n/g, '\\n')],
    ['PEM with CRLF line endings', (p) => p.pkcs8Pem.replace(/\n/g, '\r\n')],
    ['PEM flattened to one line (a password input strips newlines)', (p) => p.pkcs8Pem.replace(/\n/g, ' ')],
  ];
  for (const [name, make] of cases) {
    it(`signs with a ${name} and an independent verifier accepts it`, async () => {
      const sig = await rsaSha256Sign(await importRsaPrivateKey(make(pair)), message);
      expect(await referenceVerify(pair.publicKey, message, sig)).toBe(true);
    });
  }

  it('PKCS#1 and PKCS#8 normalize to the same PKCS#8 DER', () => {
    expect(bytesToBase64(privateKeyToPkcs8(pair.pkcs1Pem))).toBe(
      bytesToBase64(privateKeyToPkcs8(pair.pkcs8Pem)),
    );
  });

  it('rejects things that are not RSA keys', () => {
    expect(() => privateKeyToPkcs8('not a key')).toThrow(KeyFormatError);
    expect(() => privateKeyToPkcs8(bare(pair.spkiPem))).toThrow(KeyFormatError);
    expect(() => privateKeyToPkcs8('')).toThrow(KeyFormatError);
  });
});

describe('public key formats', () => {
  const cases: Array<[string, (p: TestKeyPair) => string]> = [
    ['SPKI PEM', (p) => p.spkiPem],
    ['PKCS#1 public PEM', (p) => p.pkcs1PubPem],
    ['bare SPKI base64', (p) => bare(p.spkiPem)],
    ['bare PKCS#1 public base64', (p) => bare(p.pkcs1PubPem)],
  ];
  for (const [name, make] of cases) {
    it(`verifies an independent signature with a ${name}`, async () => {
      const sig = await referenceSign(pair.privateKey, message);
      const pub = await importRsaPublicKey(make(pair));
      expect(await rsaSha256Verify(pub, message, sig)).toBe(true);
    });
  }

  it('normalizes PKCS#1 public keys to SPKI', () => {
    expect(bytesToBase64(publicKeyToSpki(pair.pkcs1PubPem))).toBe(
      bytesToBase64(publicKeyToSpki(pair.spkiPem)),
    );
  });

  it('rejects a private key where a public key is required', () => {
    expect(() => publicKeyToSpki(pair.pkcs8Pem)).toThrow(KeyFormatError);
    expect(() => publicKeyToSpki(pair.pkcs1Pem)).toThrow(KeyFormatError);
  });
});

describe('round trip', () => {
  it('verifies our own signature and rejects tampering or wrong keys', async () => {
    const priv = await importRsaPrivateKey(pair.pkcs8Pem);
    const pub = await importRsaPublicKey(pair.spkiPem);
    const sig = await rsaSha256Sign(priv, message);
    expect(await rsaSha256Verify(pub, message, sig)).toBe(true);
    expect(await rsaSha256Verify(pub, message + 'x', sig)).toBe(false);
    expect(await rsaSha256Verify(pub, message, 'AAAA')).toBe(false);
    expect(await rsaSha256Verify(pub, message, '!!not base64!!')).toBe(false);

    const otherPub = await importRsaPublicKey(other.spkiPem);
    expect(await rsaSha256Verify(otherPub, message, sig)).toBe(false);
  });

  it('tolerates a space where form decoding turned "+" into " "', async () => {
    const priv = await importRsaPrivateKey(pair.pkcs8Pem);
    const pub = await importRsaPublicKey(pair.spkiPem);
    // Find a message whose signature contains '+'.
    let sig = '';
    let msg = '';
    for (let i = 0; i < 400 && !sig.includes('+'); i++) {
      msg = `${message}#${i}`;
      sig = await rsaSha256Sign(priv, msg);
    }
    expect(sig.includes('+')).toBe(true);
    expect(await rsaSha256Verify(pub, msg, sig.replace(/\+/g, ' '))).toBe(true);
  });
});

describe('base64 helpers', () => {
  it('round-trips and accepts url-safe input', () => {
    const bytes = Uint8Array.from([251, 255, 190, 0, 1, 2]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
    expect(Array.from(base64ToBytes('-_--AAEC'))).toEqual(Array.from(bytes));
  });
});
