import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';

/**
 * The server's half of a passkey (WebAuthn Level 3,
 * https://www.w3.org/TR/webauthn-3/): what a browser sends when a person
 * creates one, and when they use it, checked here with node:crypto alone.
 *
 * Narrow on purpose. Passkeys are a second step after the password, so:
 * - the attestation statement is not checked. The platform does not choose
 *   which makes of authenticator a person may use; it asks the browser for
 *   none, and keeps the public key the authenticator data carries.
 * - three algorithms: ES256 (P-256), EdDSA (Ed25519) and RS256, which every
 *   authenticator offers one of.
 * - CBOR is read as WebAuthn writes it: definite lengths, no tags, no floats.
 *
 * Every check the specification asks of a relying party that does not verify
 * attestation is made: the type and challenge of the client data, its origin
 * (and not inside another site's frame), the hash of the site's name, the
 * user-present flag, a backup only of a passkey that can have one, the signature over the authenticator data and the hash of
 * the client data, and a signature counter that only moves forward.
 */

/** Algorithms accepted, by their COSE numbers. */
export const ALGORITHMS = { ES256: -7, EdDSA: -8, RS256: -257 } as const;
const ACCEPTED = new Set<number>(Object.values(ALGORITHMS));

/** Where a ceremony happens: the site's name (rpId) and the page's origin. */
export interface Site {
  rpId: string;
  origin: string;
}

export class WebAuthnError extends Error {}
const bad = (why: string) => new WebAuthnError(why);

// ---- base64url -------------------------------------------------------------

export const toBase64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

/** base64url as browsers send it; padding and plain base64 tolerated. Throws on anything else. */
export function fromBase64url(s: string): Buffer {
  if (!/^[A-Za-z0-9_\-+/]*={0,2}$/.test(s)) throw bad('Not base64url.');
  return Buffer.from(s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), 'base64url');
}

// ---- CBOR (RFC 8949), the part WebAuthn uses --------------------------------

const MAX_DEPTH = 8;

/** One CBOR item from `at`: its value (maps as Map, byte strings as Buffer) and where it ends. */
export function decodeCbor(b: Buffer, at = 0, depth = 0): { value: unknown; end: number } {
  const need = (p: number, n: number) => {
    if (n < 0 || p + n > b.length) throw bad('CBOR ends too soon.');
  };
  need(at, 1);
  const head = b[at]!;
  const major = head >> 5;
  const info = head & 31;
  let p = at + 1;
  let n: number;
  if (info < 24) n = info;
  else if (info === 24) {
    need(p, 1);
    n = b[p]!;
    p += 1;
  } else if (info === 25) {
    need(p, 2);
    n = b.readUInt16BE(p);
    p += 2;
  } else if (info === 26) {
    need(p, 4);
    n = b.readUInt32BE(p);
    p += 4;
  } else if (info === 27) {
    need(p, 8);
    const big = b.readBigUInt64BE(p);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw bad('CBOR number too large.');
    n = Number(big);
    p += 8;
  } else throw bad('CBOR with an indefinite or reserved length.');
  switch (major) {
    case 0:
      return { value: n, end: p };
    case 1:
      return { value: -1 - n, end: p };
    case 2:
      need(p, n);
      return { value: b.subarray(p, p + n), end: p + n };
    case 3:
      need(p, n);
      try {
        return { value: new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(p, p + n)), end: p + n };
      } catch {
        throw bad('CBOR text that is not UTF-8.');
      }
    case 4:
    case 5: {
      if (depth >= MAX_DEPTH) throw bad('CBOR nested too deep.');
      // Each item takes a byte at least: a count beyond what is left is a lie.
      if (n > b.length - p) throw bad('CBOR ends too soon.');
      if (major === 4) {
        const out: unknown[] = [];
        for (let i = 0; i < n; i++) {
          const item = decodeCbor(b, p, depth + 1);
          out.push(item.value);
          p = item.end;
        }
        return { value: out, end: p };
      }
      const map = new Map<unknown, unknown>();
      for (let i = 0; i < n; i++) {
        const key = decodeCbor(b, p, depth + 1);
        if (typeof key.value !== 'number' && typeof key.value !== 'string') throw bad('CBOR map key that is neither a number nor text.');
        if (map.has(key.value)) throw bad('CBOR map with a key twice.');
        const value = decodeCbor(b, key.end, depth + 1);
        map.set(key.value, value.value);
        p = value.end;
      }
      return { value: map, end: p };
    }
    case 7:
      if (info === 20) return { value: false, end: p };
      if (info === 21) return { value: true, end: p };
      if (info === 22) return { value: null, end: p };
      throw bad('CBOR value WebAuthn does not use.');
    default:
      throw bad('CBOR tag WebAuthn does not use.');
  }
}

// ---- authenticator data ----------------------------------------------------

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
/** The passkey can be kept in more places than the authenticator (synced), and it is. */
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;
const FLAG_ED = 0x80;

export interface AuthenticatorData {
  rpIdHash: Buffer;
  userPresent: boolean;
  userVerified: boolean;
  counter: number;
  /** On creation only: the new credential and its public key (COSE). */
  credential?: { id: Buffer; publicKey: Map<unknown, unknown> };
}

export function parseAuthenticatorData(b: Buffer): AuthenticatorData {
  if (b.length < 37) throw bad('Authenticator data too short.');
  const flags = b[32]!;
  if ((flags & FLAG_BS) !== 0 && (flags & FLAG_BE) === 0) throw bad('Backed up, though it says it cannot be.');
  const out: AuthenticatorData = {
    rpIdHash: b.subarray(0, 32),
    userPresent: (flags & FLAG_UP) !== 0,
    userVerified: (flags & FLAG_UV) !== 0,
    counter: b.readUInt32BE(33),
  };
  let p = 37;
  if (flags & FLAG_AT) {
    // AAGUID (16 bytes), the id's length (2), the id, then the public key.
    if (b.length < p + 18) throw bad('Credential data too short.');
    const length = b.readUInt16BE(p + 16);
    p += 18;
    if (length < 16 || length > 1023 || b.length < p + length) throw bad('Credential id of a wrong length.');
    const id = b.subarray(p, p + length);
    p += length;
    const key = decodeCbor(b, p);
    if (!(key.value instanceof Map)) throw bad('Public key is not a COSE key.');
    out.credential = { id, publicKey: key.value };
    p = key.end;
  }
  if (flags & FLAG_ED) p = decodeCbor(b, p).end;
  if (p !== b.length) throw bad('Authenticator data with bytes left over.');
  return out;
}

// ---- COSE keys (RFC 9053) ----------------------------------------------------

/** A COSE public key as a key node:crypto verifies with, with its algorithm. Only the three accepted. */
export function coseKey(cose: Map<unknown, unknown>): { key: KeyObject; algorithm: number } {
  const kty = cose.get(1);
  const alg = cose.get(3);
  const bytes = (label: number, length?: number) => {
    const v = cose.get(label);
    if (!Buffer.isBuffer(v) || (length !== undefined && v.length !== length)) throw bad('COSE key with a missing or wrong part.');
    return v.toString('base64url');
  };
  if (typeof alg !== 'number' || !ACCEPTED.has(alg)) throw bad('Algorithm not accepted.');
  let key: KeyObject;
  try {
    if (alg === ALGORITHMS.ES256) {
      if (kty !== 2 || cose.get(-1) !== 1) throw bad('ES256 needs a P-256 key.');
      key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: bytes(-2, 32), y: bytes(-3, 32) }, format: 'jwk' });
    } else if (alg === ALGORITHMS.EdDSA) {
      if (kty !== 1 || cose.get(-1) !== 6) throw bad('EdDSA needs an Ed25519 key.');
      key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: bytes(-2, 32) }, format: 'jwk' });
    } else {
      if (kty !== 3) throw bad('RS256 needs an RSA key.');
      key = createPublicKey({ key: { kty: 'RSA', n: bytes(-1), e: bytes(-2) }, format: 'jwk' });
      if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw bad('RSA key shorter than 2048 bits.');
    }
  } catch (err) {
    if (err instanceof WebAuthnError) throw err;
    throw bad('COSE key that is not a valid public key.');
  }
  return { key, algorithm: alg };
}

/** The key kept for a passkey: SubjectPublicKeyInfo (DER), read back with keyFromSpki. */
export const spkiOf = (key: KeyObject) => key.export({ type: 'spki', format: 'der' });
export const keyFromSpki = (spki: Buffer) => createPublicKey({ key: spki, format: 'der', type: 'spki' });

// ---- what the browser sends --------------------------------------------------

const b64 = z.string().max(16_384);

/** A new passkey, as the browser's PublicKeyCredential serializes it (toJSON, or the page's own). */
const CreatedSchema = z.object({
  id: b64,
  rawId: b64,
  type: z.literal('public-key'),
  response: z.object({ clientDataJSON: b64, attestationObject: b64, transports: z.array(z.string().max(32)).max(10).optional() }),
});

/** A passkey used, the same way. */
const AssertedSchema = z.object({
  id: b64,
  rawId: b64,
  type: z.literal('public-key'),
  response: z.object({ clientDataJSON: b64, authenticatorData: b64, signature: b64, userHandle: b64.nullish() }),
});

export const assertedId = (input: unknown): Buffer | null => {
  const r = AssertedSchema.safeParse(input);
  if (!r.success) return null;
  try {
    return fromBase64url(r.data.rawId);
  } catch {
    return null;
  }
};

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();

/** The client data: what the browser says happened, where. */
function checkClientData(raw: Buffer, type: 'webauthn.create' | 'webauthn.get', challenge: string, site: Site) {
  let data: unknown;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    throw bad('Client data is not JSON.');
  }
  const d = z.object({ type: z.string(), challenge: z.string(), origin: z.string(), crossOrigin: z.boolean().optional() }).safeParse(data);
  if (!d.success) throw bad('Client data without its parts.');
  if (d.data.type !== type) throw bad('Client data of another ceremony.');
  if (d.data.challenge !== challenge) throw bad('Challenge does not match.');
  if (d.data.origin !== site.origin) throw bad('Origin does not match.');
  if (d.data.crossOrigin === true) throw bad('Made inside another site.');
}

function checkSite(auth: AuthenticatorData, site: Site) {
  if (!auth.rpIdHash.equals(sha256(site.rpId))) throw bad('Made for another site.');
  if (!auth.userPresent) throw bad('Nobody touched the authenticator.');
}

export interface NewPasskey {
  credentialId: Buffer;
  publicKey: Buffer;
  algorithm: number;
  counter: number;
  transports: string[];
}

/** A passkey being created: checked against the challenge given for it, its public key read. */
export function verifyRegistration(input: unknown, challenge: string, site: Site): NewPasskey {
  const r = CreatedSchema.safeParse(input);
  if (!r.success) throw bad('Not a created passkey.');
  checkClientData(fromBase64url(r.data.response.clientDataJSON), 'webauthn.create', challenge, site);
  const attestation = decodeCbor(fromBase64url(r.data.response.attestationObject));
  const map = attestation.value;
  if (!(map instanceof Map) || typeof map.get('fmt') !== 'string' || !(map.get('attStmt') instanceof Map) || !Buffer.isBuffer(map.get('authData'))) {
    throw bad('Attestation object without its parts.');
  }
  const auth = parseAuthenticatorData(map.get('authData') as Buffer);
  checkSite(auth, site);
  if (!auth.credential) throw bad('No credential in the authenticator data.');
  if (!auth.credential.id.equals(fromBase64url(r.data.rawId))) throw bad('Credential id does not match.');
  const { key, algorithm } = coseKey(auth.credential.publicKey);
  return {
    credentialId: Buffer.from(auth.credential.id),
    publicKey: spkiOf(key),
    algorithm,
    counter: auth.counter,
    transports: (r.data.response.transports ?? []).filter((t) => /^[a-z-]{1,32}$/.test(t)),
  };
}

/**
 * A passkey used: the signature checked with its kept key, against the
 * challenge given for this use. The counter it now has, refused when it did not
 * move forward (a copied authenticator), unless the authenticator keeps none (0).
 */
export function verifyAssertion(input: unknown, challenge: string, site: Site, kept: { publicKey: Buffer; algorithm: number; counter: number }): { counter: number } {
  const r = AssertedSchema.safeParse(input);
  if (!r.success) throw bad('Not a used passkey.');
  const clientData = fromBase64url(r.data.response.clientDataJSON);
  checkClientData(clientData, 'webauthn.get', challenge, site);
  const authData = fromBase64url(r.data.response.authenticatorData);
  const auth = parseAuthenticatorData(authData);
  checkSite(auth, site);
  const signed = Buffer.concat([authData, sha256(clientData)]);
  const key = keyFromSpki(kept.publicKey);
  const signature = fromBase64url(r.data.response.signature);
  let right: boolean;
  try {
    right = kept.algorithm === ALGORITHMS.EdDSA ? verify(null, signed, key, signature) : verify('sha256', signed, key, signature);
  } catch {
    right = false;
  }
  if (!right) throw bad('Signature does not match.');
  if ((auth.counter !== 0 || kept.counter !== 0) && auth.counter <= kept.counter) throw bad('Signature counter went back: the authenticator may have been copied.');
  return { counter: auth.counter };
}
