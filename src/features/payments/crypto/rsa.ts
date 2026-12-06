/**
 * RSA key parsing + RSA-SHA256 (RSASSA-PKCS1-v1_5) sign/verify on Web Crypto.
 *
 * Alipay and WeChat Pay both sign with RSA-SHA256 and hand merchants keys in
 * assorted shapes: PKCS#8 or PKCS#1 PEM, SPKI or PKCS#1 public PEM, or the bare
 * base64 body with no armor (Alipay's console). Web Crypto only imports PKCS#8
 * and SPKI, so PKCS#1 gets wrapped in the matching ASN.1 envelope first.
 * Pure — no runtime bindings, no Node crypto, no npm packages.
 */

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

// ── Minimal DER ──────────────────────────────────────────────────────────────

function derLength(len: number): Uint8Array {
  if (len < 0x80) return Uint8Array.of(len);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function derWrap(tag: number, content: Uint8Array): Uint8Array {
  const len = derLength(content.length);
  const out = new Uint8Array(1 + len.length + content.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(content, 1 + len.length);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// AlgorithmIdentifier { rsaEncryption, NULL }
const RSA_ALGORITHM_ID = Uint8Array.of(
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
);

/** Read one TLV header at `offset`: tag, header length and content length. */
function readTlv(
  buf: Uint8Array,
  offset: number,
): { tag: number; headerLen: number; len: number } | null {
  if (offset + 2 > buf.length) return null;
  const tag = buf[offset];
  const first = buf[offset + 1];
  if (first < 0x80) return { tag, headerLen: 2, len: first };
  const n = first & 0x7f;
  if (n === 0 || n > 4 || offset + 2 + n > buf.length) return null;
  let len = 0;
  for (let i = 0; i < n; i++) len = len * 256 + buf[offset + 2 + i];
  return { tag, headerLen: 2 + n, len };
}

/** PKCS#1 RSAPrivateKey → PKCS#8 PrivateKeyInfo. */
export function wrapPkcs1PrivateKey(pkcs1: Uint8Array): Uint8Array {
  return derWrap(
    0x30,
    concat(Uint8Array.of(0x02, 0x01, 0x00), RSA_ALGORITHM_ID, derWrap(0x04, pkcs1)),
  );
}

/** PKCS#1 RSAPublicKey → SubjectPublicKeyInfo. */
export function wrapPkcs1PublicKey(pkcs1: Uint8Array): Uint8Array {
  return derWrap(0x30, concat(RSA_ALGORITHM_ID, derWrap(0x03, concat(Uint8Array.of(0), pkcs1))));
}

/**
 * Classify a DER blob that is either a PKCS#8 PrivateKeyInfo or a PKCS#1
 * RSAPrivateKey: both are `SEQUENCE { INTEGER 0, ... }`, and the element after the
 * version is a SEQUENCE (algorithm id) for PKCS#8 but an INTEGER (modulus) for PKCS#1.
 */
function classifyPrivateDer(der: Uint8Array): 'pkcs8' | 'pkcs1' | null {
  const outer = readTlv(der, 0);
  if (!outer || outer.tag !== 0x30) return null;
  let p = outer.headerLen;
  const version = readTlv(der, p);
  if (!version || version.tag !== 0x02) return null;
  p += version.headerLen + version.len;
  const next = readTlv(der, p);
  if (!next) return null;
  if (next.tag === 0x30) return 'pkcs8';
  if (next.tag === 0x02) return 'pkcs1';
  return null;
}

/** SPKI starts SEQUENCE { SEQUENCE {...}, BIT STRING }; PKCS#1 public is SEQUENCE { INTEGER, INTEGER }. */
function classifyPublicDer(der: Uint8Array): 'spki' | 'pkcs1' | null {
  const outer = readTlv(der, 0);
  if (!outer || outer.tag !== 0x30) return null;
  const first = readTlv(der, outer.headerLen);
  if (!first) return null;
  if (first.tag === 0x30) return 'spki';
  if (first.tag === 0x02) {
    // A PKCS#1 public key is INTEGER n, INTEGER e. A private key also opens with an
    // INTEGER (version) but follows it with a SEQUENCE or a long INTEGER list.
    const second = readTlv(der, outer.headerLen + first.headerLen + first.len);
    const end = outer.headerLen + outer.len;
    if (second?.tag === 0x02 && outer.headerLen + first.headerLen + first.len + second.headerLen + second.len === end) {
      return 'pkcs1';
    }
  }
  return null;
}

/** Body of a PEM (or bare base64), tolerant of CRLF, literal `\n` pastes and stray spaces. */
function pemBody(input: string): string {
  return input
    .replace(/\\r/g, '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
}

export class KeyFormatError extends Error {}

/** Normalize any accepted private-key input to PKCS#8 DER. */
export function privateKeyToPkcs8(input: string): Uint8Array {
  let der: Uint8Array;
  try {
    der = base64ToBytes(pemBody(input));
  } catch {
    throw new KeyFormatError('The private key is not valid PEM/base64.');
  }
  const kind = classifyPrivateDer(der);
  if (kind === 'pkcs8') return der;
  if (kind === 'pkcs1') return wrapPkcs1PrivateKey(der);
  throw new KeyFormatError('The private key is not a PKCS#8 or PKCS#1 RSA key.');
}

/** Normalize any accepted public-key input to SPKI DER. */
export function publicKeyToSpki(input: string): Uint8Array {
  let der: Uint8Array;
  try {
    der = base64ToBytes(pemBody(input));
  } catch {
    throw new KeyFormatError('The public key is not valid PEM/base64.');
  }
  const kind = classifyPublicDer(der);
  if (kind === 'spki') return der;
  if (kind === 'pkcs1') return wrapPkcs1PublicKey(der);
  throw new KeyFormatError('The public key is not an SPKI or PKCS#1 RSA key.');
}

const RSA_PARAMS = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function importRsaPrivateKey(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', toBuffer(privateKeyToPkcs8(pem)), RSA_PARAMS, false, [
    'sign',
  ]);
}

export async function importRsaPublicKey(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', toBuffer(publicKeyToSpki(pem)), RSA_PARAMS, false, [
    'verify',
  ]);
}

/** RSA-SHA256 signature of a UTF-8 message, base64 encoded. */
export async function rsaSha256Sign(key: CryptoKey, message: string): Promise<string> {
  const sig = await crypto.subtle.sign(RSA_PARAMS, key, new TextEncoder().encode(message));
  return bytesToBase64(new Uint8Array(sig));
}

/** Verify a base64 RSA-SHA256 signature. Any malformed input is simply "false". */
export async function rsaSha256Verify(
  key: CryptoKey,
  message: string,
  signatureBase64: string,
): Promise<boolean> {
  try {
    // A form-decoded '+' can arrive as a space; base64 has no spaces to preserve.
    const sig = base64ToBytes(signatureBase64.replace(/ /g, '+'));
    return await crypto.subtle.verify(
      RSA_PARAMS,
      key,
      toBuffer(sig),
      new TextEncoder().encode(message),
    );
  } catch {
    return false;
  }
}
