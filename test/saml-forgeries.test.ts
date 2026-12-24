import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignedXml } from 'xml-crypto';
import { checkSamlResponse, newRequestId, serviceProvider, type SamlPerson } from '../src/saml.js';
import { SamlIdp, type Answer } from './support/saml-idp.js';

/**
 * The ways an answer has been forged against other SAML implementations, by
 * the names they are known by: signature wrapping (XSW), comments inside a
 * name, and document types with entities. In every one the attacker has a
 * real answer the provider signed for them, and changes what is around it
 * without breaking the signature. The signature is a library's work
 * (@node-saml/node-saml); these cases hold whatever version of it is installed
 * to what the platform needs. What a sign-in does with a refused answer is in
 * saml.test.ts.
 */

const PUBLIC = 'https://statzy.example';
const sp = serviceProvider(PUBLIC);
const idp = new SamlIdp('https://idp.example');
const provider = { entityId: idp.entityId, ssoUrl: idp.ssoUrl, certificates: [idp.certificate] };

/** Who the attacker is at the provider, and who they want to be here. */
const ATTACKER = 'mallory@demo.com';
const VICTIM = 'ana@demo.com';

const read = (answer: string) => Buffer.from(answer, 'base64').toString('utf8');
const requestId = newRequestId();

/** An answer the provider signed, as text. */
const signed = (over: Partial<Answer> = {}) =>
  read(idp.answer({ inResponseTo: requestId, audience: sp.entity_id, acs: sp.acs_url, nameId: ATTACKER, attributes: { email: over.nameId ?? ATTACKER, groups: ['guests'] }, ...over }));

const check = (xml: string): Promise<SamlPerson> =>
  checkSamlResponse(provider, { publicUrl: PUBLIC, requestId, requestedAt: new Date(), response: Buffer.from(xml, 'utf8').toString('base64'), groupsAttribute: 'groups' });

const refused = async (xml: string) => {
  const outcome = await check(xml).then(
    (person) => `signed in as ${person.email}`,
    (err: { code?: string }) => err.code,
  );
  return expect(outcome, xml.slice(0, 300));
};

const ASSERTION = /<saml:Assertion[\s\S]*<\/saml:Assertion>/;
const SIGNATURE = /<Signature[\s\S]*?<\/Signature>/;
const one = (re: RegExp, xml: string) => {
  const found = re.exec(xml)?.[0];
  if (!found) throw new Error(`No ${re.source} in the answer.`);
  return found;
};

/**
 * Whether the provider's signature still verifies in a document, wherever it
 * was moved: true says the forgery is a real one, which a reader that checks
 * the signature and then looks for the assertion by its name would take.
 */
const stillSigned = (xml: string) => {
  const sig = new SignedXml({ publicCert: idp.certificate });
  sig.loadSignature(one(SIGNATURE, xml));
  return sig.checkSignature(xml);
};

/** A copy of a signed part that says it is somebody else, without its signature. */
const forged = (part: string, id = '_forged') =>
  part
    .replace(SIGNATURE, '')
    .replace(/ ID="[^"]*"/, ` ID="${id}"`)
    .replaceAll(ATTACKER, VICTIM);

describe('an answer nobody changed', () => {
  it('signs in the person it was made for, whichever part is signed', async () => {
    for (const sign of ['assertion', 'response', 'both'] as const) {
      const xml = signed({ sign });
      expect(stillSigned(xml), sign).toBe(true);
      expect(await check(xml), sign).toMatchObject({ subject: ATTACKER, email: ATTACKER, groups: ['guests'] });
    }
  });
});

describe('signature wrapping', () => {
  /** The attacker's own answer, with its signed assertion moved to `where` and a forged one in its place. */
  const wrapped = (build: (original: string, fake: string) => string) => {
    const xml = signed();
    const original = one(ASSERTION, xml);
    return xml.replace(original, () => build(original, forged(original)));
  };

  it('refuses a forged assertion beside the signed one, before it or after it (XSW3)', async () => {
    for (const xml of [wrapped((original, fake) => fake + original), wrapped((original, fake) => original + fake)]) {
      expect(stillSigned(xml)).toBe(true);
      (await refused(xml)).toBe('sso.bad_token');
    }
  });

  it('refuses a forged assertion that holds the signed one (XSW4)', async () => {
    const xml = wrapped((original, fake) => fake.replace('</saml:Assertion>', () => `${original}</saml:Assertion>`));
    expect(stillSigned(xml)).toBe(true);
    (await refused(xml)).toBe('sso.bad_token');
  });

  it('refuses the signature moved to the forged assertion, with the signed one put elsewhere (XSW5, XSW6)', async () => {
    const parts = (original: string, fake: string) => {
      const signature = one(SIGNATURE, original);
      const bare = original.replace(signature, '');
      const withSignature = (s: string) => fake.replace('</saml:Issuer>', () => `</saml:Issuer>${s}`);
      return { signature, bare, withSignature };
    };
    // Beside it, or inside the signature itself.
    const beside = wrapped((original, fake) => {
      const { signature, bare, withSignature } = parts(original, fake);
      return withSignature(signature) + bare;
    });
    const inside = wrapped((original, fake) => {
      const { signature, bare, withSignature } = parts(original, fake);
      return withSignature(signature.replace('</Signature>', () => `<Object>${bare}</Object></Signature>`));
    });
    for (const xml of [beside, inside]) {
      expect(stillSigned(xml)).toBe(true);
      (await refused(xml)).toBe('sso.bad_token');
    }
  });

  it('refuses the signed assertion hidden where nobody looks, in Extensions or in an Object (XSW7, XSW8)', async () => {
    const extensions = wrapped((original, fake) => `<samlp:Extensions>${original}</samlp:Extensions>${fake}`);
    const object = wrapped((original, fake) => `${fake}<Object xmlns="http://www.w3.org/2000/09/xmldsig#">${original}</Object>`);
    for (const xml of [extensions, object]) {
      expect(stillSigned(xml)).toBe(true);
      (await refused(xml)).toBe('sso.bad_token');
    }
  });

  it('refuses a forged response around the signed one (XSW1, XSW2)', async () => {
    const xml = signed({ sign: 'response' });
    const original = xml.replace(/^<\?xml[^>]*>\s*/, '');
    const fake = forged(original);
    const signature = one(SIGNATURE, original);
    const bare = original.replace(signature, '');
    const around = [
      // The signed response inside the forged one, whole; or without its signature, which the forged one carries.
      fake.replace('</samlp:Response>', () => `${original}</samlp:Response>`),
      fake.replace('</saml:Issuer>', () => `</saml:Issuer>${signature}${bare}`),
      fake.replace('</saml:Issuer>', () => `</saml:Issuer>${signature.replace('</Signature>', () => `<Object>${bare}</Object></Signature>`)}`),
    ];
    for (const forgery of around) {
      expect(stillSigned(forgery)).toBe(true);
      (await refused(forgery)).toBe('sso.bad_token');
    }
  });

  it('refuses two elements with the id that was signed', async () => {
    const xml = signed();
    const original = one(ASSERTION, xml);
    const id = / ID="([^"]*)"/.exec(original)![1]!;
    (await refused(xml.replace(original, () => `<samlp:Extensions>${original}</samlp:Extensions>${forged(original, id)}`))).toBe('sso.bad_token');
    (await refused(xml.replace(original, () => forged(original, id).replace('</saml:Issuer>', () => `</saml:Issuer>${one(SIGNATURE, original)}`)))).toBe('sso.bad_token');
  });

  it('refuses a name changed inside what is signed, and what only claims to be signed', async () => {
    (await refused(signed().replaceAll(ATTACKER, VICTIM))).toBe('sso.bad_token');
    // A signature that names nothing, or something outside the document.
    (await refused(signed().replace(/URI="#[^"]*"/, 'URI=""'))).toBe('sso.bad_token');
    (await refused(signed().replace(/URI="#[^"]*"/, 'URI="https://idp.example/assertion.xml"'))).toBe('sso.bad_token');
  });

  it('refuses a signature made with the provider’s certificate as a shared secret (HMAC)', async () => {
    const sig = new SignedXml({
      privateKey: idp.certificate,
      signatureAlgorithm: 'http://www.w3.org/2000/09/xmldsig#hmac-sha1',
      canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
    });
    sig.enableHMAC();
    sig.addReference({
      xpath: "//*[local-name(.)='Assertion']",
      transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
      digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    });
    sig.computeSignature(signed({ sign: 'none', nameId: VICTIM }), { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' } });
    (await refused(sig.getSignedXml())).toBe('sso.bad_token');
  });
});

describe('comments inside a name', () => {
  // The provider lets anyone register a domain of their own, so the attacker is, truly, ana@demo.com.attacker.example.
  const LONGER = `${VICTIM}.attacker.example`;

  it('read the name whole: a comment the signature does not cover cuts nothing off it', async () => {
    const xml = signed({ nameId: LONGER });
    const cut = xml.replaceAll(LONGER, `${VICTIM}<!-- -->.attacker.example`);
    expect(cut).not.toBe(xml);
    // The signature holds: canonical XML leaves comments out.
    expect(stillSigned(cut)).toBe(true);
    expect(await check(cut)).toMatchObject({ subject: LONGER, email: LONGER });
  });

  it('do the same with the email and the groups, which give the teams', async () => {
    const xml = signed({ nameId: 'opaque-id', nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', attributes: { email: LONGER, groups: ['sales-guests'] } });
    const cut = xml.replace(LONGER, `${VICTIM}<!-- -->.attacker.example`).replace('sales-guests', 'sales<!-- -->-guests');
    expect(stillSigned(cut)).toBe(true);
    expect(await check(cut)).toMatchObject({ email: LONGER, groups: ['sales-guests'] });
  });

  it('are the only thing left out: an instruction in the middle of a name breaks its signature', async () => {
    (await refused(signed({ nameId: LONGER }).replaceAll(LONGER, `${VICTIM}<?x?>.attacker.example`))).toBe('sso.bad_token');
    (await refused(signed({ nameId: LONGER }).replaceAll(LONGER, `${VICTIM}<x/>.attacker.example`))).toBe('sso.bad_token');
  });
});

describe('document types and entities', () => {
  let server: Server;
  let address = '';
  let asked = 0;
  beforeAll(async () => {
    server = createServer((_req, res) => {
      asked++;
      res.end(`<!ENTITY who "${VICTIM}">`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x.dtd`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('refuses an answer that declares a document type, whether or not anything in it is used', async () => {
    const xml = signed();
    for (const doctype of ['<!DOCTYPE samlp:Response>', '<!doctype x>', `<!DOCTYPE x [<!ENTITY who "${VICTIM}">]>`, `<!DOCTYPE x [<!ATTLIST saml:Assertion Id ID #IMPLIED>]>`]) {
      (await refused(doctype + xml)).toBe('sso.bad_token');
    }
  });

  it('expands no entity of its own, and reads no file and no address to find one (XXE)', async () => {
    const xml = signed().replaceAll(ATTACKER, '&who;');
    for (const declared of [`<!ENTITY who "${VICTIM}">`, '<!ENTITY who SYSTEM "file:///etc/passwd">', `<!ENTITY who SYSTEM "${address}">`, `<!ENTITY % all SYSTEM "${address}"> %all;`]) {
      (await refused(`<!DOCTYPE x [${declared}]>${xml}`)).toBe('sso.bad_token');
    }
    (await refused(`<!DOCTYPE x SYSTEM "${address}">${xml}`)).toBe('sso.bad_token');
    // Named without being declared.
    (await refused(xml)).toBe('sso.bad_token');
    expect(asked).toBe(0);
  });

  it('spends no time on entities made of entities (a billion laughs)', async () => {
    const levels = Array.from({ length: 12 }, (_, i) => `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`).join('');
    const xml = `<!DOCTYPE x [<!ENTITY l0 "ha">${levels}]>${signed().replaceAll(ATTACKER, '&l12;')}`;
    const started = performance.now();
    (await refused(xml)).toBe('sso.bad_token');
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('reads the five entities XML has, and characters by their number, as the characters they are', async () => {
    const name = `O'Neil & "Sons" <demo>`;
    expect(await check(signed({ attributes: { email: ATTACKER, displayName: name } }))).toMatchObject({ name });
    // A letter written by its number is the same letter to the signature, so this is still who was signed.
    expect(await check(signed().replaceAll(ATTACKER, ATTACKER.replace('m', '&#x6d;')))).toMatchObject({ email: ATTACKER });
  });
});
