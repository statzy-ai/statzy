import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/**
 * A passkey authenticator for tests, as a browser and its security key would
 * answer: real keys (P-256, Ed25519 or RSA), the authenticator data, the CBOR
 * of the attestation and of the key, and signatures. What it sends can be bent
 * one way at a time (another challenge, origin or site, no touch, a counter
 * that goes back, a broken signature) to see each refused.
 */

// ---- CBOR, the writing half ----------------------------------------------------

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) {
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

export function cbor(v: unknown): Buffer {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') {
    const b = Buffer.from(v, 'utf8');
    return Buffer.concat([head(3, b.length), b]);
  }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  if (v === false) return Buffer.from([0xf4]);
  if (v === true) return Buffer.from([0xf5]);
  if (v === null) return Buffer.from([0xf6]);
  throw new Error(`cbor: ${typeof v}`);
}

// ---- the authenticator ------------------------------------------------------------

export type TestAlgorithm = 'ES256' | 'EdDSA' | 'RS256';

/** Ways to bend one answer. */
export interface Bend {
  type?: string;
  challenge?: string;
  origin?: string;
  crossOrigin?: boolean;
  rpId?: string;
  /** No touch: the user-present flag off. */
  absent?: boolean;
  /** The counter to sign with, instead of the next one. */
  counter?: number;
  /** A signature that does not match. */
  broken?: boolean;
  /** Another credential id in the JSON than in the authenticator data. */
  otherId?: boolean;
  /** A COSE algorithm number to claim instead of the key's. */
  alg?: number;
}

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');

export class TestAuthenticator {
  readonly credentialId = randomBytes(32);
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
  /** Signatures made so far; 0 for an authenticator that keeps no counter (`counts: false`). */
  counter = 0;

  constructor(
    readonly algorithm: TestAlgorithm = 'ES256',
    private readonly options: { counts?: boolean; rsaBits?: number } = {},
  ) {
    const pair =
      algorithm === 'ES256'
        ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
        : algorithm === 'EdDSA'
          ? generateKeyPairSync('ed25519')
          : generateKeyPairSync('rsa', { modulusLength: options.rsaBits ?? 2048 });
    this.privateKey = pair.privateKey;
    this.publicKey = pair.publicKey;
  }

  get id() {
    return b64(this.credentialId);
  }

  private coseKey(alg?: number): Map<number, unknown> {
    const jwk = this.publicKey.export({ format: 'jwk' });
    const bytes = (s: string | undefined) => Buffer.from(s ?? '', 'base64url');
    if (this.algorithm === 'ES256') return new Map<number, unknown>([[1, 2], [3, alg ?? -7], [-1, 1], [-2, bytes(jwk.x)], [-3, bytes(jwk.y)]]);
    if (this.algorithm === 'EdDSA') return new Map<number, unknown>([[1, 1], [3, alg ?? -8], [-1, 6], [-2, bytes(jwk.x)]]);
    return new Map<number, unknown>([[1, 3], [3, alg ?? -257], [-1, bytes(jwk.n)], [-2, bytes(jwk.e)]]);
  }

  private authData(rpId: string, bend: Bend, withCredential: boolean): Buffer {
    if (this.options.counts !== false) this.counter += 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(bend.counter ?? this.counter);
    let flags = bend.absent ? 0 : 0x01;
    const parts: Buffer[] = [sha256(bend.rpId ?? rpId), Buffer.from([0]), counter];
    if (withCredential) {
      flags |= 0x40;
      const length = Buffer.alloc(2);
      length.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), length, this.credentialId, cbor(this.coseKey(bend.alg)));
    }
    parts[1] = Buffer.from([flags]);
    return Buffer.concat(parts);
  }

  private clientData(type: string, challenge: string, origin: string, bend: Bend): Buffer {
    return Buffer.from(
      JSON.stringify({
        type: bend.type ?? type,
        challenge: bend.challenge ?? challenge,
        origin: bend.origin ?? origin,
        ...(bend.crossOrigin !== undefined ? { crossOrigin: bend.crossOrigin } : { crossOrigin: false }),
      }),
    );
  }

  /** What navigator.credentials.create gives back, serialized as the web app sends it. */
  create(options: { challenge: string; rp: { id: string } }, origin: string, bend: Bend = {}) {
    const authData = this.authData(options.rp.id, bend, true);
    const attestationObject = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return {
      id: bend.otherId ? b64(randomBytes(32)) : this.id,
      rawId: bend.otherId ? b64(randomBytes(32)) : this.id,
      type: 'public-key',
      response: { clientDataJSON: b64(this.clientData('webauthn.create', options.challenge, origin, bend)), attestationObject: b64(attestationObject), transports: ['usb'] },
    };
  }

  /** What navigator.credentials.get gives back. */
  get(options: { challenge: string; rpId: string }, origin: string, bend: Bend = {}) {
    const authData = this.authData(options.rpId, bend, false);
    const clientData = this.clientData('webauthn.get', options.challenge, origin, bend);
    const signed = Buffer.concat([authData, sha256(clientData)]);
    const signature = this.algorithm === 'EdDSA' ? sign(null, signed, this.privateKey) : sign('sha256', signed, this.privateKey);
    if (bend.broken) signature.writeUInt8(signature.readUInt8(signature.length - 1) ^ 0xff, signature.length - 1);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature), userHandle: null },
    };
  }
}
