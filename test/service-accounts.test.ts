import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { addAreaMember, createArea, createToken, createUser, listPeople, organizationAdminView, removeMember, setMember, setPassword, storePasswordHash } from '../src/admin.js';
import { authenticate } from '../src/auth.js';
import { createInvitation, createPasswordReset } from '../src/access.js';
import { countedMailer, type Mailer } from '../src/mail.js';
import { openSession } from '../src/sessions.js';
import { Dashboards } from '../src/dashboards/service.js';
import { Workspace } from '../src/workspace.js';
import { isServiceEmail } from '../src/service-accounts.js';
import { buildWorld, DATASET, PASSWORD, sampleDashboard, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * Service accounts (PLAT-5): members of a team that are not people. A lead makes them with a role and areas and gives
 * them tokens; they never sign in, are left out of the lists of people and of mail, and their tokens outlive the lead
 * who made them, until the account is deleted.
 */

let world: World;
let app: Hono;
const ana = new TestClient(() => app);
const marta = new TestClient(() => app);
const luis = new TestClient(() => app);
const BASE = '/api/admin/teams/demo/spain/service-accounts';

const v1 = (path: string, token: string) => app.request(`http://localhost${path}`, { headers: { host: 'localhost', authorization: `Bearer ${token}` } });

beforeAll(async () => {
  world = await buildWorld();
  await createUser(world.db, { email: 'marta@demo.com', name: 'Marta' });
  await setPassword(world.db, { email: 'marta@demo.com', password: PASSWORD });
  await setMember(world.db, { team: 'demo/spain', email: 'marta@demo.com', role: 'lead' });
  await createArea(world.db, { team: 'demo/spain', name: 'North', slug: 'north' });
  await addAreaMember(world.db, { team: 'demo/spain', area: 'north', email: 'luis@demo.com' });
  const ana0 = (await authenticate(world.db, world.tokens.anaSpain))!;
  await new Workspace(world.services, ana0).saveDataset(DATASET);
  const boards = new Dashboards(world.services, ana0);
  const saved = await boards.save({ name: 'sales', doc: sampleDashboard(), source: 'web' });
  await boards.publish('sales', 'team', saved.version);
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  for (const [client, email] of [
    [ana, 'ana@demo.com'],
    [marta, 'marta@demo.com'],
    [luis, 'luis@demo.com'],
  ] as const) {
    await client.req('POST', '/api/auth/login', { email, password: PASSWORD });
    await client.req('POST', '/api/me/team', { team: 'demo/spain' });
  }
});

afterAll(async () => {
  await world?.db.close();
});

let nightly = '';
let nightlyEmail = '';
let apiToken = '';
let apiPrefix = '';

describe('a service account', () => {
  it('is made by a lead, with a role and areas, and only a lead sees them', async () => {
    const made = await marta.req('POST', BASE, { name: '  Nightly   export ', role: 'viewer', areas: ['north'] });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ name: 'Nightly export', role: 'viewer', areas: ['north'], tokens: [] });
    nightly = made.json.id;
    const [row] = await world.db.query<{ email: string; kind: string; password_hash: string | null }>('SELECT email, kind, password_hash FROM users WHERE id = $1', [nightly]);
    expect(row).toMatchObject({ kind: 'service', password_hash: null });
    expect(isServiceEmail(row!.email)).toBe(true);
    nightlyEmail = row!.email;

    expect((await ana.req('GET', BASE)).json.accounts.map((a: { name: string }) => a.name)).toEqual(['Nightly export']);
    // A member who is not a lead finds nothing to manage.
    expect((await luis.req('GET', BASE)).status).toBe(404);
    expect((await luis.req('POST', BASE, { name: 'Mine', role: 'editor' })).status).toBe(404);
  });

  it('refuses a bad name, a lead’s role, an area the team does not have, and an id of no account', async () => {
    expect((await ana.req('POST', BASE, { name: ' ', role: 'viewer' })).json.code).toBe('service.name');
    expect((await ana.req('POST', BASE, { name: 'Boss', role: 'lead' })).json.code).toBe('service.role');
    const area = await ana.req('POST', BASE, { name: 'Elsewhere', role: 'viewer', areas: ['south'] });
    expect(area.json).toMatchObject({ code: 'service.no_area', params: { p1: 'south' } });
    expect((await ana.req('PATCH', `${BASE}/00000000-0000-0000-0000-000000000000`, { name: 'X' })).status).toBe(404);
    // A person is not one: their id finds no service account.
    const [person] = await world.db.query<{ id: string }>("SELECT id FROM users WHERE email = 'luis@demo.com'");
    expect((await ana.req('DELETE', `${BASE}/${person!.id}`)).json.code).toBe('service.not_found');
  });

  it('is changed: its name, role and areas', async () => {
    const changed = await ana.req('PATCH', `${BASE}/${nightly}`, { role: 'editor', areas: [] });
    expect(changed.json).toMatchObject({ name: 'Nightly export', role: 'editor', areas: [] });
    const back = await ana.req('PATCH', `${BASE}/${nightly}`, { role: 'viewer', areas: ['north'] });
    expect(back.json).toMatchObject({ role: 'viewer', areas: ['north'] });
  });

  it('is left out of the lists of people: members, areas, the organization, the installation', async () => {
    const team = await ana.req('GET', '/api/admin/teams/demo/spain');
    expect(team.json.members.map((m: { email: string }) => m.email)).not.toContain(nightlyEmail);
    expect(team.json.areas.find((a: { id: string }) => a.id === 'north').members).toEqual(['luis@demo.com']);
    const [org] = await world.db.query<{ id: string }>("SELECT id FROM organizations WHERE slug = 'demo'");
    const view = await organizationAdminView(world.db, org!.id);
    // Ana, Luis and Marta: not the service account.
    expect(view.teams.find((t) => t.id === 'spain')!.members).toBe(3);
    expect((await listPeople(world.db)).people.map((p) => p.email)).not.toContain(nightlyEmail);
    // Nor among those a dashboard is shared with or sent to.
    const access = await ana.req('GET', '/api/dashboards/sales/access');
    expect(access.status).toBe(200);
    expect(access.json.members.map((m: { email: string }) => m.email)).toEqual(expect.arrayContaining(['ana@demo.com', 'luis@demo.com']));
    expect(access.json.members.map((m: { email: string }) => m.email)).not.toContain(nightlyEmail);
  });

  it('gets a token shown once, which reads with its role and areas; the log keeps only its prefix', async () => {
    const made = await marta.req('POST', `${BASE}/${nightly}/tokens`, { name: 'Sheet', expires_days: 30, scope: 'api' });
    expect(made.status).toBe(200);
    expect(made.json).toMatchObject({ scope: 'api', read_only: false, account: 'Nightly export' });
    expect(made.json.api_url).toMatch(/\/api\/v1$/);
    apiToken = made.json.token;
    apiPrefix = made.json.prefix;
    const listed = (await ana.req('GET', BASE)).json.accounts[0];
    expect(listed.tokens).toEqual([expect.objectContaining({ prefix: apiPrefix, name: 'Sheet', scope: 'api' })]);
    expect(JSON.stringify(listed)).not.toContain(apiToken);

    const datasets = await v1('/api/v1/datasets', apiToken);
    expect(datasets.status).toBe(200);
    const who = (await authenticate(world.db, apiToken, 'api'))!;
    expect(who).toMatchObject({ role: 'viewer', userId: nightly });

    const log = await world.db.query<{ action: string; target: string; details: unknown }>("SELECT action, target, details FROM audit_log WHERE action LIKE 'service.%' ORDER BY id");
    expect(log.map((e) => e.action)).toEqual(['service.create', 'service.update', 'service.update', 'service.token_create']);
    expect(log[0]!.target).toBe('Nightly export');
    expect(log.at(-1)!.target).toBe(`Nightly export / ${apiPrefix}`);
    expect(JSON.stringify(log)).not.toContain(apiToken);
  });

  it('works for the assistant with its role: an editor saves, a read-only token is offered nothing that saves', async () => {
    const editor = await ana.req('POST', BASE, { name: 'Agent', role: 'editor' });
    const t = await ana.req('POST', `${BASE}/${editor.json.id}/tokens`, { scope: 'mcp', expires_days: 30 });
    const who = (await authenticate(world.db, t.json.token))!;
    expect(who.role).toBe('editor');
    const saved = await new Dashboards(world.services, who).save({ name: 'agent-board', doc: sampleDashboard(), source: 'mcp' });
    expect(saved.version).toBe(1);
    const ro = await ana.req('POST', `${BASE}/${editor.json.id}/tokens`, { scope: 'mcp', read_only: true, expires_days: 30 });
    expect(ro.json.read_only).toBe(true);
    expect((await authenticate(world.db, ro.json.token))!.readOnly).toBe(true);
    // The read API's tokens only read anyway: the flag is not kept on them.
    const api = await ana.req('POST', `${BASE}/${editor.json.id}/tokens`, { scope: 'api', read_only: true, expires_days: 30 });
    expect(api.json.read_only).toBe(false);
    await ana.req('DELETE', `${BASE}/${editor.json.id}`);
  });

  it('never signs in, has no password to set or reset, and is not invited or made a member as a person', async () => {
    const login = await new TestClient(() => app).req('POST', '/api/auth/login', { email: nightlyEmail, password: PASSWORD });
    expect(login.status).toBeGreaterThanOrEqual(400);
    await expect(openSession(world.db, nightly)).rejects.toMatchObject({ code: 'service.no_sign_in' });
    await expect(world.db.transaction((tx) => storePasswordHash(tx, { id: nightly, email: nightlyEmail }, 'x'))).rejects.toMatchObject({ code: 'service.no_sign_in' });
    expect(await createPasswordReset(world.db, nightlyEmail)).toBeNull();
    const [team] = await world.db.query<{ id: string }>("SELECT id FROM teams WHERE slug = 'spain'");
    const [anaId] = await world.db.query<{ id: string }>("SELECT id FROM users WHERE email = 'ana@demo.com'");
    await expect(createInvitation(world.db, { email: nightlyEmail, invitedBy: anaId!.id, target: { kind: 'team', teamId: team!.id, role: 'editor' } })).rejects.toMatchObject({
      code: 'service.not_invited',
    });
    // Nor made a lead through the people's routes, nor given a personal token there.
    await expect(setMember(world.db, { team: 'demo/spain', email: nightlyEmail, role: 'lead' })).rejects.toMatchObject({ code: 'person.not_found' });
    await expect(createToken(world.db, { team: 'demo/spain', email: nightlyEmail })).rejects.toMatchObject({ code: 'person.not_found' });
    // And nobody takes an address of its domain for a person.
    await expect(createUser(world.db, { email: 'svc-000000000000@service.statzy.invalid', name: 'Fake' })).rejects.toMatchObject({ code: 'email.invalid' });
    // Its password was never set: the token still works.
    expect((await v1('/api/v1/datasets', apiToken)).status).toBe(200);
  });

  it('is never written to: the mail is dropped', async () => {
    const sent: string[] = [];
    const mailer: Mailer = { send: async (m) => void sent.push(m.to) };
    const counted = countedMailer(mailer);
    await counted.send({ to: nightlyEmail, subject: 'Hi', text: 'Hi' });
    await counted.send({ to: 'luis@demo.com', subject: 'Hi', text: 'Hi' });
    expect(sent).toEqual(['luis@demo.com']);
  });

  it('keeps its tokens when the lead who made it leaves', async () => {
    await removeMember(world.db, { team: 'demo/spain', email: 'marta@demo.com' });
    expect((await v1('/api/v1/datasets', apiToken)).status).toBe(200);
  });

  it('loses one token when it is revoked, and all when the account is deleted', async () => {
    const second = await ana.req('POST', `${BASE}/${nightly}/tokens`, { scope: 'api', expires_days: 30 });
    const revoked = await ana.req('DELETE', `${BASE}/${nightly}/tokens/${second.json.prefix}`);
    expect(revoked.status).toBe(200);
    expect((await v1('/api/v1/datasets', second.json.token)).status).toBe(401);
    expect((await v1('/api/v1/datasets', apiToken)).status).toBe(200);

    const deleted = await ana.req('DELETE', `${BASE}/${nightly}`);
    expect(deleted.json).toEqual({ name: 'Nightly export' });
    expect((await v1('/api/v1/datasets', apiToken)).status).toBe(401);
    expect((await ana.req('GET', BASE)).json.accounts).toEqual([]);
    const log = await world.db.query<{ action: string }>("SELECT action FROM audit_log WHERE action IN ('service.token_revoke', 'service.delete') ORDER BY id");
    expect(log.map((e) => e.action)).toEqual(['service.delete', 'service.token_revoke', 'service.delete']);
  });
});
