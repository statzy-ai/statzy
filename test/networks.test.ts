import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { addOrganizationAdmin, createInvitation } from '../src/access.js';
import { createOrganization, createTeam, findTeam, issueToken, setMember } from '../src/admin.js';
import { createApp } from '../src/app.js';
import { authenticate } from '../src/auth.js';
import { inNetworks, parseNetwork, parseNetworks } from '../src/networks.js';
import { buildWorld, PASSWORD, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * Networks an organization's people may sign in from: the ranges an admin
 * writes, and where they hold: signing in, each request of a session, the
 * organization's administration, personal tokens and connections; never
 * installation admins.
 *
 * demo: Ana (organization admin), Luis and Eva. The server is behind one proxy
 * (TRUST_PROXY=1), so each browser's address is the X-Forwarded-For it sends.
 */

const INSIDE = '203.0.113.5';
const OUTSIDE = '198.51.100.7';

describe('ranges', () => {
  it('are read as one spelling: the network part, a prefix, an address alone a range of one', () => {
    expect(parseNetwork('203.0.113.0/24')).toBe('203.0.113.0/24');
    expect(parseNetwork(' 10.1.2.3/8 ')).toBe('10.0.0.0/8');
    expect(parseNetwork('192.0.2.7')).toBe('192.0.2.7/32');
    expect(parseNetwork('0.0.0.0/0')).toBe('0.0.0.0/0');
    expect(parseNetwork('2001:DB8:1:2::5/32')).toBe('2001:db8::/32');
    expect(parseNetwork('2001:db8::1')).toBe('2001:db8::1/128');
    expect(parseNetwork('2001:db8:aaaa:bbbb:cccc::/52')).toBe('2001:db8:aaaa:b000::/52');
    expect(parseNetwork('::ffff:192.0.2.1')).toBe('192.0.2.1/32');
  });

  it('refuse what is not an address or a range', () => {
    for (const bad of ['example.com', '10.0.0.0/33', '2001:db8::/129', '192.0.2.1:80', '[::1]', '10.0.0.0/8/1', '10.0.0.0/x', '300.1.1.1', '', '/24']) {
      expect(parseNetwork(bad), bad).toBeNull();
    }
    expect(() => parseNetworks(['10.0.0.0/8', 'nope'])).toThrow(/"nope" is not an address/);
    expect(() => parseNetworks(Array.from({ length: 101 }, (_, i) => `10.0.${i}.0/24`))).toThrow(/At most 100/);
    expect(() => parseNetworks(42)).toThrow(expect.objectContaining({ code: 'org.bad_networks' }));
  });

  it('come as a list or as typed (lines, commas), each once', () => {
    expect(parseNetworks('203.0.113.0/24\n2001:db8::/32, 203.0.113.9/24\n\n')).toEqual(['203.0.113.0/24', '2001:db8::/32']);
    expect(parseNetworks([])).toEqual([]);
  });

  it('hold an address when it is in one of them; any when there are none; none the server cannot tell', () => {
    const list = ['203.0.113.0/24', '2001:db8::/32'];
    expect(inNetworks('203.0.113.200', list)).toBe(true);
    expect(inNetworks('::ffff:203.0.113.1', list)).toBe(true);
    expect(inNetworks('2001:db8:5::1', list)).toBe(true);
    expect(inNetworks('203.0.114.1', list)).toBe(false);
    expect(inNetworks('2001:db9::1', list)).toBe(false);
    expect(inNetworks(undefined, list)).toBe(false);
    expect(inNetworks(undefined, [])).toBe(true);
  });
});

let world: World;
let app: Hono;

class Browser extends TestClient {
  constructor(public from: string) {
    super(() => app);
  }
  override req(method: string, path: string, body?: unknown, init: { headers?: Record<string, string> } = {}) {
    return super.req(method, path, body, { headers: { 'x-forwarded-for': this.from, ...init.headers } });
  }
  login(email: string) {
    return this.req('POST', '/api/auth/login', { email, password: PASSWORD });
  }
}

const call = (path: string, token: string, from: string, method = 'GET') =>
  app.request(`http://localhost${path}`, { method, headers: { host: 'localhost', authorization: `Bearer ${token}`, 'x-forwarded-for': from } });
const refusals = () => world.db.query<{ details: { via: string; address: string } }>("SELECT details FROM audit_log WHERE action = 'auth.network_refused' ORDER BY id");

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US', trustProxy: 1 }).app as unknown as Hono;
  await addOrganizationAdmin(world.db, { organization: 'demo', email: 'ana@demo.com' });
  // Luis also works in another organization, which allows anywhere.
  await createOrganization(world.db, { name: 'Other', slug: 'other' });
  await createTeam(world.db, { organization: 'other', name: 'Ops' });
  await setMember(world.db, { team: 'other/ops', email: 'luis@demo.com', role: 'editor' });
});
afterAll(async () => {
  await world?.db.close();
});

describe('an organization that allows only its networks', () => {
  const ana = new Browser(INSIDE);
  const luis = new Browser(INSIDE);
  const eva = new Browser(INSIDE);

  it('is set by its admin, who sees the address the server sees, and cannot leave it out', async () => {
    await ana.login('ana@demo.com');
    await luis.login('luis@demo.com');
    await eva.login('eva@demo.com');
    expect((await ana.req('GET', '/api/admin/orgs/demo')).json).toMatchObject({ allowed_networks: [], your_address: INSIDE });
    expect((await luis.req('PUT', '/api/admin/orgs/demo/networks', { networks: ['203.0.113.0/24'] })).status).toBe(404);
    expect(await ana.req('PUT', '/api/admin/orgs/demo/networks', { networks: ['198.51.100.0/24'] })).toMatchObject({
      status: 400,
      json: { code: 'org.networks_without_you', params: { p1: INSIDE } },
    });
    expect((await ana.req('PUT', '/api/admin/orgs/demo/networks', { networks: ['203.0.113.9/24', 'bad'] })).json.code).toBe('org.bad_network');
    expect((await ana.req('PUT', '/api/admin/orgs/demo/networks', { networks: '203.0.113.9/24\n2001:db8::/32' })).json).toEqual({ networks: ['203.0.113.0/24', '2001:db8::/32'] });
    expect((await ana.req('GET', '/api/admin/orgs/demo')).json.allowed_networks).toEqual(['203.0.113.0/24', '2001:db8::/32']);
    const logged = await world.db.query<{ details: Record<string, unknown> }>("SELECT details FROM audit_log WHERE action = 'org.networks'");
    expect(logged.at(-1)!.details).toEqual({ networks: ['203.0.113.0/24', '2001:db8::/32'] });
  });

  it('refuses signing in from elsewhere to someone it is all they have, and writes it down', async () => {
    const away = new Browser(OUTSIDE);
    expect(await away.login('eva@demo.com')).toMatchObject({ status: 403, json: { code: 'auth.network', error: 'Your organization only allows sign-in from its networks.' } });
    expect((await away.req('GET', '/api/me')).status).toBe(401);
    expect((await new Browser('2001:db8::42').login('eva@demo.com')).json).toEqual({ ok: true });
    // A wrong password from elsewhere is still just a wrong password.
    expect((await away.req('POST', '/api/auth/login', { email: 'eva@demo.com', password: 'not it' })).status).toBe(401);
    expect((await refusals()).map((r) => r.details)).toEqual([{ via: 'password', address: OUTSIDE }]);
  });

  it('ends what a session of hers opens from elsewhere: the same cookie works again inside', async () => {
    expect((await eva.req('GET', '/api/me')).status).toBe(200);
    eva.from = OUTSIDE;
    expect((await eva.req('GET', '/api/me')).status).toBe(401);
    eva.from = INSIDE;
    expect((await eva.req('GET', '/api/me')).json.teams.map((t: { id: string }) => t.id)).toEqual(['demo/colombia']);
  });

  it('leaves its teams and its administration out for someone who works elsewhere too', async () => {
    await addOrganizationAdmin(world.db, { organization: 'demo', email: 'luis@demo.com' });
    luis.from = OUTSIDE;
    const me = (await luis.req('GET', '/api/me')).json;
    expect(me.teams.map((t: { id: string }) => t.id)).toEqual(['other/ops']);
    expect(me.active_team).toBe('other/ops');
    expect(me.admin.organizations).toEqual([]);
    expect((await luis.req('POST', '/api/me/team', { team: 'demo/spain' })).status).not.toBe(200);
    expect(await luis.req('GET', '/api/admin/orgs/demo')).toMatchObject({ status: 403, json: { code: 'auth.network' } });
    expect((await luis.req('GET', '/api/admin/teams/demo/spain')).json.code).toBe('auth.network');
    // Signing in from there works: another organization allows it.
    expect((await new Browser(OUTSIDE).login('luis@demo.com')).json).toEqual({ ok: true });
    luis.from = INSIDE;
    expect((await luis.req('GET', '/api/me')).json.admin.organizations).toEqual([{ id: 'demo', name: 'Demo Company' }]);
    expect((await luis.req('GET', '/api/admin/orgs/demo')).status).toBe(200);
  });

  it('holds personal tokens and connections to its networks, and writes a refusal down once an hour', async () => {
    const mcp = world.tokens.anaSpain;
    const ana = (await authenticate(world.db, mcp))!;
    const api = (await issueToken(world.db, { userId: ana.userId, teamId: ana.teamId, name: 'Sheet', scope: 'api' })).token;
    expect((await call('/api/v1/datasets', api, INSIDE)).status).toBe(200);
    const refused = await call('/api/v1/datasets', api, OUTSIDE);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'auth.network' });
    expect((await call('/mcp', mcp, OUTSIDE, 'POST')).status).toBe(403);
    expect((await call('/api/v1/datasets', api, OUTSIDE)).status).toBe(403);
    // Another organization's token is its own business.
    const ops = (await findTeam(world.db, 'other/ops'))!;
    const luisId = (await world.db.query<{ id: string }>("SELECT id FROM users WHERE email = 'luis@demo.com'"))[0]!.id;
    const luisApi = (await issueToken(world.db, { userId: luisId, teamId: ops.id, name: 'Sheet', scope: 'api' })).token;
    expect((await call('/api/v1/datasets', luisApi, OUTSIDE)).status).toBe(200);
    const tokenRefusals = (await refusals()).filter((r) => r.details.via !== 'password');
    expect(tokenRefusals).toEqual([{ details: { via: 'api', address: OUTSIDE } }]);
  });

  it('never holds back an installation admin', async () => {
    await world.db.query("UPDATE users SET is_admin = true WHERE email = 'eva@demo.com'");
    try {
      const away = new Browser(OUTSIDE);
      expect((await away.login('eva@demo.com')).json).toEqual({ ok: true });
      expect((await away.req('GET', '/api/me')).json.teams.map((t: { id: string }) => t.id)).toEqual(['demo/colombia']);
      // Nor does it ask her to be inside the list she saves for someone else's organization.
      expect((await away.req('PUT', '/api/admin/orgs/demo/networks', { networks: ['203.0.113.0/24'] })).json).toEqual({ networks: ['203.0.113.0/24'] });
    } finally {
      await world.db.query("UPDATE users SET is_admin = false WHERE email = 'eva@demo.com'");
    }
  });

  it('holds invitations accepted from elsewhere, and lets anyone in again once the list is empty', async () => {
    const team = (await findTeam(world.db, 'demo/spain'))!;
    const anaId = (await world.db.query<{ id: string }>("SELECT id FROM users WHERE email = 'ana@demo.com'"))[0]!.id;
    const { token } = await createInvitation(world.db, { email: 'nora@demo.com', invitedBy: anaId, target: { kind: 'team', teamId: team.id, role: 'viewer' } });
    const away = new Browser(OUTSIDE);
    // She joins (the account is made), but no session opens from there.
    expect((await away.req('POST', `/api/invitations/${token}/accept`, { name: 'Nora', password: 'a long enough password' })).json.code).toBe('auth.network');
    expect((await away.req('GET', '/api/me')).status).toBe(401);
    expect((await ana.req('PUT', '/api/admin/orgs/demo/networks', { networks: [] })).json).toEqual({ networks: [] });
    expect((await away.req('POST', '/api/auth/login', { email: 'nora@demo.com', password: 'a long enough password' })).json).toEqual({ ok: true });
    expect((await new Browser(OUTSIDE).login('eva@demo.com')).json).toEqual({ ok: true });
  });
});
