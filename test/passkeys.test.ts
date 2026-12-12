import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { addOrganizationAdmin } from '../src/access.js';
import { createApp } from '../src/app.js';
import { codeAt, fromBase32, stepOf } from '../src/two-factor.js';
import { buildWorld, PASSWORD, type World } from './helpers.js';
import { ORIGIN, TestClient } from './support/http.js';
import { TestAuthenticator } from './support/authenticator.js';

/**
 * Passkeys as the second step of signing in, next to the authenticator app:
 * added and removed in Security, used after the password, set up where an
 * organization requires two steps, and the recovery codes that come with them.
 *
 * Team demo/spain: Ana (lead, organization admin), Luis (viewer); Eva in demo/colombia.
 */

let world: World;
let app: Hono;

class Browser extends TestClient {
  constructor() {
    super(() => app);
  }
  login(email: string, password = PASSWORD) {
    return this.req('POST', '/api/auth/login', { email, password });
  }
  /** Shows it is the person with a passkey: the challenge, then what the authenticator signs. */
  async confirmWith(key: TestAuthenticator) {
    const options = (await this.req('POST', '/api/me/passkeys/confirm', {})).json;
    return { passkey: key.get(options, ORIGIN) };
  }
  /** Adds a passkey, with what shows it is the person where it is on. */
  async add(key: TestAuthenticator, name?: string, proof: Record<string, unknown> = {}) {
    const options = await this.req('POST', '/api/me/passkeys/options', proof);
    if (options.status !== 200) return options;
    return this.req('POST', '/api/me/passkeys', { credential: key.create(options.json, ORIGIN), ...(name ? { name } : {}) });
  }
  /** The second step of a sign-in with a passkey. */
  async secondStep(ticket: string, key: TestAuthenticator, bend: Parameters<TestAuthenticator['get']>[2] = {}) {
    const options = await this.req('POST', '/api/auth/passkey/options', { ticket });
    if (options.status !== 200) return options;
    return this.req('POST', '/api/auth/passkey/verify', { ticket, credential: key.get(options.json, ORIGIN, bend) });
  }
}

const code = (secret: string, ahead = 0) => codeAt(fromBase32(secret), stepOf(Date.now()) + ahead);

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  await addOrganizationAdmin(world.db, { organization: 'demo', email: 'ana@demo.com' });
});
afterAll(async () => {
  await world?.db.close();
});

describe('a person adds a passkey in Security', () => {
  const ana = new Browser();
  const elsewhere = new Browser();
  const laptop = new TestAuthenticator('ES256');
  const phone = new TestAuthenticator('EdDSA');
  let recovery: string[] = [];

  it('as the first way of two-step sign-in: no code asked, recovery codes given, other sessions closed', async () => {
    await ana.login('ana@demo.com');
    await elsewhere.login('ana@demo.com');
    const options = (await ana.req('POST', '/api/me/passkeys/options', {})).json;
    expect(options).toMatchObject({
      rp: { id: 'localhost', name: 'Statzy' },
      user: { name: 'ana@demo.com', displayName: 'Ana' },
      pubKeyCredParams: [{ alg: -7 }, { alg: -8 }, { alg: -257 }],
      excludeCredentials: [],
      attestation: 'none',
    });
    // The user handle is the person's id, never their email.
    expect(Buffer.from(options.user.id, 'base64url')).toHaveLength(16);
    const added = await ana.req('POST', '/api/me/passkeys', { credential: laptop.create(options, ORIGIN), name: 'Work laptop' });
    expect(added.json.passkey).toMatchObject({ name: 'Work laptop', last_used_at: null });
    recovery = added.json.recovery_codes;
    expect(recovery).toHaveLength(10);
    expect((await ana.req('GET', '/api/me/two-factor')).json).toMatchObject({ enabled: true, app_since: null, passkeys: [{ name: 'Work laptop' }], recovery_left: 10 });
    expect((await elsewhere.req('GET', '/api/me')).status).toBe(401);
    expect((await ana.req('GET', '/api/me')).status).toBe(200);
    const logged = await world.db.query<{ action: string }>("SELECT action FROM audit_log WHERE action = 'two_factor.passkey_added'");
    expect(logged).toHaveLength(1);
  });

  it('refuses a challenge used twice, one too old, and what was made for another site', async () => {
    const options = (await ana.req('POST', '/api/me/passkeys/options', await ana.confirmWith(laptop))).json;
    const other = new TestAuthenticator();
    expect((await ana.req('POST', '/api/me/passkeys', { credential: other.create(options, 'https://evil.example') })).json.code).toBe('passkey.not_created');
    // The challenge went with that attempt.
    expect((await ana.req('POST', '/api/me/passkeys', { credential: other.create(options, ORIGIN) })).json.code).toBe('passkey.expired');
    const late = (await ana.req('POST', '/api/me/passkeys/options', await ana.confirmWith(laptop))).json;
    await world.db.query("UPDATE passkey_challenges SET created_at = now() - interval '6 minutes'");
    expect((await ana.req('POST', '/api/me/passkeys', { credential: other.create(late, ORIGIN) })).json.code).toBe('passkey.expired');
  });

  it('adds another only after a code or a passkey shows it is them; the recovery codes stay', async () => {
    expect((await ana.add(phone)).json.code).toBe('two_factor.wrong_code');
    expect((await ana.add(phone, undefined, { code: 'nope-nope' })).json.code).toBe('two_factor.wrong_code');
    // A passkey used on another page's challenge does not confirm.
    const options = (await ana.req('POST', '/api/me/passkeys/confirm', {})).json;
    expect((await ana.add(phone, undefined, { passkey: laptop.get({ ...options, challenge: 'b3RoZXI' }, ORIGIN) })).json.code).toBe('two_factor.passkey_failed');
    const added = await ana.add(phone, undefined, await ana.confirmWith(laptop));
    expect(added.json).toMatchObject({ passkey: { name: 'Passkey 2' }, recovery_codes: [] });
    // The same authenticator is not added twice: the browser is told it has one.
    const again = (await ana.req('POST', '/api/me/passkeys/options', await ana.confirmWith(phone))).json;
    expect(again.excludeCredentials.map((c: { id: string }) => c.id).sort()).toEqual([laptop.id, phone.id].sort());
    expect((await ana.req('POST', '/api/me/passkeys', { credential: phone.create(again, ORIGIN) })).json.code).toBe('passkey.exists');
    expect((await ana.req('GET', '/api/me/two-factor')).json).toMatchObject({ passkeys: [{ name: 'Work laptop' }, { name: 'Passkey 2' }], recovery_left: 10 });
  });

  it('signs in with the password and either passkey', async () => {
    const b = new Browser();
    const first = await b.login('ana@demo.com');
    expect(first.json).toEqual({ two_factor: 'code', ticket: expect.any(String), methods: ['passkey'] });
    const options = (await b.req('POST', '/api/auth/passkey/options', { ticket: first.json.ticket })).json;
    expect(options).toMatchObject({ rpId: 'localhost', userVerification: 'discouraged' });
    expect(options.allowCredentials.map((c: { id: string }) => c.id).sort()).toEqual([laptop.id, phone.id].sort());
    expect((await b.req('POST', '/api/auth/passkey/verify', { ticket: first.json.ticket, credential: phone.get(options, ORIGIN) })).json).toEqual({ ok: true });
    expect((await b.req('GET', '/api/me')).status).toBe(200);
    const c = new Browser();
    expect((await c.secondStep((await c.login('ana@demo.com')).json.ticket, laptop)).json).toEqual({ ok: true });
    const signedIn = await world.db.query<{ details: { method: string } }>("SELECT details FROM audit_log WHERE action = 'auth.sign_in' ORDER BY id DESC LIMIT 1");
    expect(signedIn[0]!.details.method).toBe('passkey');
    expect((await ana.req('GET', '/api/me/two-factor')).json.passkeys.every((k: { last_used_at: string | null }) => k.last_used_at)).toBe(true);
  });

  it('refuses a passkey that does not sign right, one used again, or someone else’s', async () => {
    const b = new Browser();
    const { ticket } = (await b.login('ana@demo.com')).json;
    expect(await b.secondStep(ticket, laptop, { broken: true })).toMatchObject({ status: 400, json: { code: 'two_factor.passkey_failed' } });
    // An answer replayed: its challenge is used up, and its counter is behind.
    const options = (await b.req('POST', '/api/auth/passkey/options', { ticket })).json;
    const signed = laptop.get(options, ORIGIN);
    expect((await b.req('POST', '/api/auth/passkey/verify', { ticket, credential: signed })).json).toEqual({ ok: true });
    const next = new Browser();
    const nextTicket = (await next.login('ana@demo.com')).json.ticket;
    expect((await next.req('POST', '/api/auth/passkey/verify', { ticket: nextTicket, credential: signed })).json.code).toBe('two_factor.passkey_failed');
    // Eva's passkey, used on Ana's sign-in.
    const eva = new Browser();
    await eva.login('eva@demo.com');
    const evaKey = new TestAuthenticator();
    await eva.add(evaKey);
    expect((await next.secondStep(nextTicket, evaKey)).json.code).toBe('two_factor.passkey_failed');
    // A counter that went back: the authenticator may have been copied.
    expect((await next.secondStep(nextTicket, laptop, { counter: 1 })).json.code).toBe('two_factor.passkey_failed');
    expect((await next.req('GET', '/api/me')).status).toBe(401);
    const failed = await world.db.query("SELECT 1 FROM audit_log WHERE action = 'auth.two_factor_failed' AND target = 'ana@demo.com'");
    expect(failed.length).toBeGreaterThanOrEqual(4);
  });

  it('takes a recovery code as the second step, without the app', async () => {
    const b = new Browser();
    const { ticket } = (await b.login('ana@demo.com')).json;
    expect((await b.req('POST', '/api/auth/two-factor', { ticket, code: '123456' })).json.code).toBe('two_factor.wrong_code');
    expect((await b.req('POST', '/api/auth/two-factor', { ticket, code: recovery[0] })).json).toEqual({ ok: true });
    expect((await ana.req('GET', '/api/me/two-factor')).json.recovery_left).toBe(9);
  });

  it('makes new recovery codes and sets the app up only after a passkey or a code', async () => {
    expect((await ana.req('POST', '/api/me/two-factor/recovery', {})).json.code).toBe('two_factor.wrong_code');
    const renewed = await ana.req('POST', '/api/me/two-factor/recovery', await ana.confirmWith(phone));
    expect(renewed.json.recovery_codes).toHaveLength(10);
    recovery = renewed.json.recovery_codes;
    expect((await ana.req('POST', '/api/me/two-factor/setup', {})).json.code).toBe('two_factor.wrong_code');
    const setup = await ana.req('POST', '/api/me/two-factor/setup', { code: recovery[0] });
    expect(setup.json.secret).toMatch(/^[A-Z2-7]{32}$/);
    const on = await ana.req('POST', '/api/me/two-factor/confirm', { code: code(setup.json.secret) });
    // With passkeys she has recovery codes already: they stay, and her sessions too.
    expect(on.json).toEqual({ recovery_codes: [] });
    expect((await ana.req('GET', '/api/me/two-factor')).json).toMatchObject({ enabled: true, app_since: expect.any(String), recovery_left: 9 });
    expect((await new Browser().login('ana@demo.com')).json.methods).toEqual(['app', 'passkey']);
    // The app goes again, with a passkey: the passkeys keep it on.
    expect((await ana.req('POST', '/api/me/two-factor/off', await ana.confirmWith(laptop))).json).toEqual({ ok: true });
    expect((await ana.req('GET', '/api/me/two-factor')).json).toMatchObject({ enabled: true, app_since: null, recovery_left: 9 });
  });

  it('removes passkeys after a code or a passkey; with the last one two-step sign-in is off and the recovery codes go', async () => {
    const [first, second] = (await ana.req('GET', '/api/me/two-factor')).json.passkeys as { id: string }[];
    expect((await ana.req('POST', `/api/me/passkeys/${first!.id}/remove`, {})).json.code).toBe('two_factor.wrong_code');
    expect((await ana.req('POST', '/api/me/passkeys/00000000-0000-0000-0000-000000000000/remove', await ana.confirmWith(laptop))).json.code).toBe('passkey.not_found');
    // The passkey being removed may itself be the one that confirms.
    expect((await ana.req('POST', `/api/me/passkeys/${first!.id}/remove`, await ana.confirmWith(laptop))).json).toEqual({ ok: true });
    expect((await ana.req('GET', '/api/me/two-factor')).json).toMatchObject({ enabled: true, passkeys: [{ id: second!.id }] });
    expect((await ana.req('POST', `/api/me/passkeys/${second!.id}/remove`, { code: recovery[1] })).json).toEqual({ ok: true });
    expect((await ana.req('GET', '/api/me/two-factor')).json).toEqual({ enabled: false, app_since: null, passkeys: [], required: false, recovery_left: 0 });
    expect(await world.db.query("SELECT 1 FROM user_recovery_codes r JOIN users u ON u.id = r.user_id WHERE u.email = 'ana@demo.com'")).toHaveLength(0);
    expect((await new Browser().login('ana@demo.com')).json).toEqual({ ok: true });
    const removed = await world.db.query("SELECT 1 FROM audit_log WHERE action = 'two_factor.passkey_removed'");
    expect(removed).toHaveLength(2);
  });
});

describe('an organization that requires two steps', () => {
  const ana = new Browser();
  const key = new TestAuthenticator('RS256');

  it('accepts a passkey set up at the next sign-in instead of the app', async () => {
    await ana.login('ana@demo.com');
    expect((await ana.req('PUT', '/api/admin/orgs/demo/two-factor', { required: true })).json).toEqual({ required: true });
    const b = new Browser();
    const first = await b.login('luis@demo.com');
    expect(first.json).toEqual({ two_factor: 'enroll', ticket: expect.any(String), methods: [] });
    const options = (await b.req('POST', '/api/auth/passkey/setup', { ticket: first.json.ticket })).json;
    expect(options).toMatchObject({ rp: { id: 'localhost' }, user: { name: 'luis@demo.com', displayName: 'Luis' } });
    expect((await b.req('GET', '/api/me')).status).toBe(401);
    const done = await b.req('POST', '/api/auth/passkey/setup/confirm', { ticket: first.json.ticket, credential: key.create(options, ORIGIN), name: 'Security key' });
    expect(done.json.recovery_codes).toHaveLength(10);
    expect((await b.req('GET', '/api/me')).status).toBe(200);
    expect((await b.req('GET', '/api/me/two-factor')).json).toMatchObject({ enabled: true, required: true, passkeys: [{ name: 'Security key' }] });
    // A ticket sets it up once.
    expect((await b.req('POST', '/api/auth/passkey/setup', { ticket: first.json.ticket })).json.code).toBe('two_factor.ticket');
    // The team's page shows it on.
    const team = await ana.req('GET', '/api/admin/teams/demo/spain');
    expect(team.json.members.find((m: { email: string }) => m.email === 'luis@demo.com').two_factor).toBe(true);
  });

  it('keeps the last passkey where it is required, and an admin takes it off someone who lost it', async () => {
    const luis = new Browser();
    expect((await luis.secondStep((await luis.login('luis@demo.com')).json.ticket, key)).json).toEqual({ ok: true });
    const [only] = (await luis.req('GET', '/api/me/two-factor')).json.passkeys as { id: string }[];
    expect((await luis.req('POST', `/api/me/passkeys/${only!.id}/remove`, await luis.confirmWith(key))).json.code).toBe('two_factor.required');
    expect((await ana.req('DELETE', '/api/admin/teams/demo/spain/members/luis@demo.com/two-factor')).json).toEqual({ ok: true });
    expect(await world.db.query("SELECT 1 FROM user_passkeys p JOIN users u ON u.id = p.user_id WHERE u.email = 'luis@demo.com'")).toHaveLength(0);
    expect((await new Browser().login('luis@demo.com')).json.two_factor).toBe('enroll');
  });

  it('closes the sessions of members with neither the app nor a passkey when it starts to be required', async () => {
    expect((await ana.req('PUT', '/api/admin/orgs/demo/two-factor', { required: false })).json).toEqual({ required: false });
    const eva = new Browser();
    expect((await eva.login('eva@demo.com')).json.two_factor).toBe('code');
    const luis = new Browser();
    expect((await luis.login('luis@demo.com')).json).toEqual({ ok: true });
    // Eva has a passkey (added above): her sessions stay; Luis's go.
    await world.db.query("INSERT INTO sessions (id, user_id, token_hash, expires_at) SELECT gen_random_uuid(), id, 'eva-session', now() + interval '1 day' FROM users WHERE email = 'eva@demo.com'");
    expect((await ana.req('PUT', '/api/admin/orgs/demo/two-factor', { required: true })).json).toEqual({ required: true });
    expect((await luis.req('GET', '/api/me')).status).toBe(401);
    expect(await world.db.query("SELECT 1 FROM sessions WHERE token_hash = 'eva-session'")).toHaveLength(1);
    await ana.req('PUT', '/api/admin/orgs/demo/two-factor', { required: false });
  });
});
