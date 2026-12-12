import { describe, expect, it } from 'vitest';
import { decodeCbor, parseAuthenticatorData, verifyAssertion, verifyRegistration, WebAuthnError, type Site } from '../src/webauthn.js';
import { cbor, TestAuthenticator, type Bend, type TestAlgorithm } from './support/authenticator.js';

/**
 * The server's half of a passkey, checked against a test authenticator with
 * real keys: each thing the specification asks a relying party to check,
 * refused one at a time.
 */

const site: Site = { rpId: 'statzy.example', origin: 'https://statzy.example' };
const challenge = 'Y2hhbGxlbmdlLWNoYWxsZW5nZS1jaGFsbGVuZ2UtMTI';
const creating = { challenge, rp: { id: site.rpId } };
const using = { challenge, rpId: site.rpId };

const hex = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

describe('CBOR', () => {
  it('reads the examples of RFC 8949 that WebAuthn uses', () => {
    const read = (h: string) => decodeCbor(hex(h)).value;
    expect(read('00')).toBe(0);
    expect(read('17')).toBe(23);
    expect(read('1818')).toBe(24);
    expect(read('1903e8')).toBe(1000);
    expect(read('1a000f4240')).toBe(1_000_000);
    expect(read('1b000000e8d4a51000')).toBe(1_000_000_000_000);
    expect(read('20')).toBe(-1);
    expect(read('3863')).toBe(-100);
    expect(read('4401020304')).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(read('6449455446')).toBe('IETF');
    expect(read('62c3bc')).toBe('ü');
    expect(read('83010203')).toEqual([1, 2, 3]);
    expect(read('8301820203820405')).toEqual([1, [2, 3], [4, 5]]);
    expect(read('a201020304')).toEqual(
      new Map([
        [1, 2],
        [3, 4],
      ]),
    );
    expect(read('a26161016162820203')).toEqual(
      new Map<unknown, unknown>([
        ['a', 1],
        ['b', [2, 3]],
      ]),
    );
    expect([read('f4'), read('f5'), read('f6')]).toEqual([false, true, null]);
    // Where an item ends: what follows it is the caller's.
    expect(decodeCbor(hex('0102'), 0).end).toBe(1);
  });

  it('refuses what WebAuthn does not write, and anything cut short or malformed', () => {
    const refused = (h: string) => expect(() => decodeCbor(hex(h))).toThrow(WebAuthnError);
    refused('5f42010243030405ff'); // indefinite length
    refused('c074323031332d30332d32315432303a30343a30305a'); // a tag
    refused('f93c00'); // a float
    refused('1c'); // reserved length
    refused('44010203'); // bytes cut short
    refused('83 01 02'); // array cut short
    refused('9b 00000000ffffffff 00'); // a count beyond what is left
    refused('a2 01 02 01 03'); // a key twice
    refused('a1 4101 02'); // a key that is bytes
    refused('62 c328'); // text that is not UTF-8
    refused('818181818181818181818100'); // nested too deep
    refused('');
  });
});

describe('a passkey created', () => {
  it.each<TestAlgorithm>(['ES256', 'EdDSA', 'RS256'])('with %s gives its id, key and counter, and the key checks what it signs', (alg) => {
    const a = new TestAuthenticator(alg);
    const made = verifyRegistration(a.create(creating, site.origin), challenge, site);
    expect(made.credentialId.equals(a.credentialId)).toBe(true);
    expect(made.algorithm).toBe({ ES256: -7, EdDSA: -8, RS256: -257 }[alg]);
    expect(made.counter).toBe(1);
    expect(made.transports).toEqual(['usb']);
    const kept = { publicKey: made.publicKey, algorithm: made.algorithm, counter: made.counter };
    expect(verifyAssertion(a.get(using, site.origin), challenge, site, kept)).toEqual({ counter: 2 });
  });

  it.each<[string, Bend]>([
    ['of another ceremony', { type: 'webauthn.get' }],
    ['for another challenge', { challenge: 'b3RoZXI' }],
    ['on another origin', { origin: 'https://evil.example' }],
    ['inside another site’s frame', { crossOrigin: true }],
    ['for another site', { rpId: 'evil.example' }],
    ['without a touch', { absent: true }],
    ['with another id than its data', { otherId: true }],
    ['with an algorithm not accepted (ES384)', { alg: -35 }],
  ])('is refused %s', (_, bend) => {
    const a = new TestAuthenticator();
    expect(() => verifyRegistration(a.create(creating, site.origin, bend), challenge, site)).toThrow(WebAuthnError);
  });

  it('is refused with a short RSA key, or anything that is not one', () => {
    const short = new TestAuthenticator('RS256', { rsaBits: 1024 });
    expect(() => verifyRegistration(short.create(creating, site.origin), challenge, site)).toThrow(/2048/);
    expect(() => verifyRegistration({ id: 'x' }, challenge, site)).toThrow(WebAuthnError);
    expect(() => verifyRegistration(null, challenge, site)).toThrow(WebAuthnError);
    const a = new TestAuthenticator().create(creating, site.origin);
    expect(() => verifyRegistration({ ...a, response: { ...a.response, attestationObject: 'AAAA' } }, challenge, site)).toThrow(WebAuthnError);
    expect(() => verifyRegistration({ ...a, response: { ...a.response, clientDataJSON: 'bm90IGpzb24' } }, challenge, site)).toThrow(WebAuthnError);
  });
});

describe('a passkey used', () => {
  const keep = (a: TestAuthenticator) => {
    const made = verifyRegistration(a.create(creating, site.origin), challenge, site);
    return { publicKey: made.publicKey, algorithm: made.algorithm, counter: made.counter };
  };

  it.each<[string, Bend]>([
    ['of another ceremony', { type: 'webauthn.create' }],
    ['for another challenge', { challenge: 'b3RoZXI' }],
    ['on another origin', { origin: 'http://statzy.example' }],
    ['inside another site’s frame', { crossOrigin: true }],
    ['for another site', { rpId: 'evil.example' }],
    ['without a touch', { absent: true }],
    ['with a signature that does not match', { broken: true }],
    ['with a counter that did not move forward (a copy)', { counter: 1 }],
  ])('is refused %s', (_, bend) => {
    const a = new TestAuthenticator();
    const kept = keep(a);
    expect(() => verifyAssertion(a.get(using, site.origin, bend), challenge, site, kept)).toThrow(WebAuthnError);
  });

  it('with another passkey’s key is refused', () => {
    const a = new TestAuthenticator();
    const b = new TestAuthenticator();
    expect(() => verifyAssertion(b.get(using, site.origin), challenge, site, keep(a))).toThrow(/Signature/);
  });

  it('from an authenticator that keeps no counter works every time', () => {
    const a = new TestAuthenticator('EdDSA', { counts: false });
    const kept = keep(a);
    expect(kept.counter).toBe(0);
    expect(verifyAssertion(a.get(using, site.origin), challenge, site, kept)).toEqual({ counter: 0 });
    expect(verifyAssertion(a.get(using, site.origin), challenge, site, kept)).toEqual({ counter: 0 });
  });
});

describe('authenticator data', () => {
  it('skips extensions, and refuses bytes left over or a credential cut short', () => {
    const base = Buffer.concat([Buffer.alloc(32), Buffer.from([0x81]), Buffer.from([0, 0, 0, 7])]);
    const withExtensions = Buffer.concat([base, cbor(new Map([['credProtect', 2]]))]);
    expect(parseAuthenticatorData(withExtensions)).toMatchObject({ userPresent: true, counter: 7 });
    expect(() => parseAuthenticatorData(Buffer.concat([withExtensions, Buffer.from([0])]))).toThrow(/left over/);
    expect(() => parseAuthenticatorData(Buffer.alloc(36))).toThrow(/too short/);
    const attested = Buffer.concat([Buffer.alloc(32), Buffer.from([0x41]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, 40]), Buffer.alloc(10)]);
    expect(() => parseAuthenticatorData(attested)).toThrow(/wrong length/);
  });
});
