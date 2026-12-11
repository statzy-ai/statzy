import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createToken, createUser, removeMember, setMember, setPassword } from '../src/admin.js';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import { createExtract, runExtract } from '../src/extracts.js';
import type { Mailer, MailMessage } from '../src/mail.js';
import { MemoryResults } from '../src/results.js';
import { runDueSchedules, Schedules } from '../src/schedules/service.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, PASSWORD, sampleDashboard, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * Scheduled work handed over (PLAT-5): a lead makes a delivery, a scheduled question or an extract run as themselves
 * or as one of the team's service accounts. It then reads with that member's access, keeps going when its author
 * leaves, and stops when the member it runs as does. Never automatic: a lead's choice, in the activity log.
 *
 * Team demo/spain: Ana (lead), Marta (editor, schedules), Luis (viewer).
 */

let world: World;
let app: Hono;
const who: Record<string, Principal> = {};
const ana = new TestClient(() => app);
const BASE = '/api/admin/teams/demo/spain';
const outbox: MailMessage[] = [];
const mailer: Mailer = { send: async (m) => void outbox.push(m) };
let handed = '';
let kept = '';
let mine = '';
let question = '';
let agent = '';
let reader = '';

const scheduled = async () => (await ana.req('GET', `${BASE}/scheduled`)).json;
const row = (table: string, id: string) => world.db.query<{ paused: boolean; last_error: string | null; run_as: string | null }>(`SELECT paused, last_error, run_as FROM ${table} WHERE id = $1`, [id]).then((r) => r[0]!);

beforeAll(async () => {
  world = await buildWorld();
  world.services = { ...world.services, results: new MemoryResults() };
  await createUser(world.db, { email: 'marta@demo.com', name: 'Marta' });
  await setPassword(world.db, { email: 'marta@demo.com', password: PASSWORD });
  await setMember(world.db, { team: 'demo/spain', email: 'marta@demo.com', role: 'editor' });
  for (const [key, email] of [
    ['ana', 'ana@demo.com'],
    ['marta', 'marta@demo.com'],
  ] as const) {
    who[key] = (await authenticate(world.db, (await createToken(world.db, { team: 'demo/spain', email })).token))!;
  }
  await new Workspace(world.services, who['ana']!).saveDataset(DATASET);
  const boards = new Dashboards(world.services, who['marta']!);
  const saved = await boards.save({ name: 'sales', doc: sampleDashboard(), source: 'web' });
  await boards.publish('sales', 'team', saved.version);
  const schedules = new Schedules(world.services, who['marta']!, { send: async () => undefined });
  handed = (await schedules.create('sales', { frequency: 'daily', hour: 8, recipients: ['ana@demo.com'] })).id;
  kept = (await schedules.create('sales', { frequency: 'weekly', weekday: 1, hour: 9, recipients: ['ana@demo.com'] })).id;
  mine = (await schedules.createPersonal('sales', { frequency: 'daily', hour: 7 })).id;
  // A question for the analysis assistant, set as Marta would (its runs need a model: not run here).
  question = randomUUID();
  await world.db.query(
    `INSERT INTO analysis_schedules (id, team_id, created_by, question, alert_when, language, frequency, weekday, month_day, hour, next_run_at, share)
     VALUES ($1, $2, $3, 'How did returns go?', NULL, 'en', 'weekly', 1, NULL, 9, now() + interval '1 day', false)`,
    [question, who['marta']!.teamId, who['marta']!.userId],
  );
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  await ana.req('POST', '/api/auth/login', { email: 'ana@demo.com', password: PASSWORD });
  await ana.req('POST', '/api/me/team', { team: 'demo/spain' });
  agent = (await ana.req('POST', `${BASE}/service-accounts`, { name: 'Reports', role: 'editor' })).json.id;
  reader = (await ana.req('POST', `${BASE}/service-accounts`, { name: 'Sheet', role: 'viewer' })).json.id;
});

afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('scheduled work handed over', () => {
  it('lists who it runs as, whether its author is here, and the service accounts to pick', async () => {
    const list = await scheduled();
    expect(list.deliveries.find((d: { id: string }) => d.id === handed)).toMatchObject({ by: 'Marta', author_here: true, runs_as: null });
    expect(list.service_accounts.map((a: { name: string; role: string }) => [a.name, a.role])).toEqual([
      ['Reports', 'editor'],
      ['Sheet', 'viewer'],
    ]);
  });

  it('goes to a service account, and the activity log says so', async () => {
    const done = await ana.req('PUT', `${BASE}/scheduled/deliveries/${handed}/run-as`, { run_as: agent });
    expect(done.status).toBe(200);
    expect(done.json).toEqual({ id: handed, what: 'Sales', runs_as: { id: agent, name: 'Reports', service: true } });
    expect((await row('dashboard_schedules', handed)).run_as).toBe(agent);
    const listed = (await scheduled()).deliveries.find((d: { id: string }) => d.id === handed);
    expect(listed).toMatchObject({ by: 'Marta', runs_as: { name: 'Reports', service: true } });
    const [entry] = await world.db.query<{ target: string; details: Record<string, unknown> }>("SELECT target, details FROM audit_log WHERE action = 'schedule.run_as'");
    expect(entry).toEqual({ target: 'Sales', details: { runs_as: 'Reports' } });

    const q = await ana.req('PUT', `${BASE}/scheduled/investigations/${question}/run-as`, { run_as: agent });
    expect(q.json.runs_as.name).toBe('Reports');
  });

  it('refuses someone’s own delivery, a viewer for a team’s delivery, and anyone but the lead or a service account', async () => {
    expect((await ana.req('PUT', `${BASE}/scheduled/deliveries/${mine}/run-as`, { run_as: agent })).json.code).toBe('run_as.personal');
    expect((await ana.req('PUT', `${BASE}/scheduled/deliveries/${kept}/run-as`, { run_as: reader })).json.code).toBe('run_as.viewer');
    // A person is not handed one: only the lead themselves.
    expect((await ana.req('PUT', `${BASE}/scheduled/deliveries/${kept}/run-as`, { run_as: who['marta']!.userId })).json.code).toBe('run_as.not_member');
    expect((await ana.req('PUT', `${BASE}/scheduled/deliveries/${kept}/run-as`, { run_as: 'anyone' })).json.code).toBe('run_as.not_member');
    expect((await ana.req('PUT', `${BASE}/scheduled/deliveries/${randomUUID()}/run-as`, { run_as: 'me' })).status).toBe(404);
    // A viewer may still read for a question or an extract.
    expect((await ana.req('PUT', `${BASE}/scheduled/investigations/${question}/run-as`, { run_as: reader })).status).toBe(200);
    expect((await ana.req('PUT', `${BASE}/scheduled/investigations/${question}/run-as`, { run_as: agent })).status).toBe(200);
    // Nobody but a lead hands anything over.
    const luis = new TestClient(() => app);
    await luis.req('POST', '/api/auth/login', { email: 'luis@demo.com', password: PASSWORD });
    expect((await luis.req('PUT', `${BASE}/scheduled/deliveries/${kept}/run-as`, { run_as: 'me' })).status).toBe(404);
  });

  it('keeps going when its author leaves, while what nobody handed over stops', async () => {
    await removeMember(world.db, { team: 'demo/spain', email: 'marta@demo.com' });
    expect(await row('dashboard_schedules', handed)).toMatchObject({ paused: false, run_as: agent });
    expect(await row('dashboard_schedules', kept)).toMatchObject({ paused: true, last_error: 'owner_left' });
    expect(await row('analysis_schedules', question)).toMatchObject({ paused: false, run_as: agent });
    const listed = (await scheduled()).deliveries.find((d: { id: string }) => d.id === handed);
    expect(listed.author_here).toBe(false);
  });

  it('runs with the access of the member it runs as', async () => {
    const [due] = await world.db.query<{ next_run_at: Date }>('SELECT next_run_at FROM dashboard_schedules WHERE id = $1', [handed]);
    await runDueSchedules(world.services, mailer, new Date(new Date(due!.next_run_at).getTime() + 60_000));
    expect(outbox.map((m) => m.to)).toEqual(['ana@demo.com']);
    expect(outbox[0]!.subject).toContain('Sales');
    const [after] = await world.db.query<{ last_status: string; paused: boolean }>('SELECT last_status, paused FROM dashboard_schedules WHERE id = $1', [handed]);
    expect(after).toEqual({ last_status: 'sent', paused: false });
  });

  it('cannot go back to an author who left; the lead takes it over, or the service account', async () => {
    expect((await ana.req('PUT', `${BASE}/scheduled/deliveries/${kept}/run-as`, { run_as: 'author' })).json.code).toBe('run_as.author_gone');
    const taken = await ana.req('PUT', `${BASE}/scheduled/deliveries/${kept}/run-as`, { run_as: 'me' });
    expect(taken.json.runs_as).toMatchObject({ name: 'Ana', service: false });
    // Still paused until a lead resumes it: handing it over does not.
    expect(await row('dashboard_schedules', kept)).toMatchObject({ paused: true });
    expect((await ana.req('PATCH', `${BASE}/scheduled/deliveries/${kept}`, { paused: false })).status).toBe(200);
    expect(await row('dashboard_schedules', kept)).toMatchObject({ paused: false });
  });

  it('stops when the member it runs as leaves: a deleted service account', async () => {
    await ana.req('DELETE', `${BASE}/service-accounts/${agent}`);
    expect(await row('dashboard_schedules', handed)).toMatchObject({ paused: true, last_error: 'owner_left' });
    expect(await row('analysis_schedules', question)).toMatchObject({ paused: true, last_error: 'owner_left' });
    // What runs as the lead goes on.
    expect(await row('dashboard_schedules', kept)).toMatchObject({ paused: false });
  });

  it('hands an extract over too, and it reads as that member', async () => {
    const services = { ...world.services, files: world.files };
    const made = await createExtract(world.db, who['ana']!, { dataset: 'sales_by_campaign', table: 'sales_history', mode: 'replace', every_minutes: 60 });
    const sheet = await ana.req('PUT', `${BASE}/scheduled/extracts/${made.id}/run-as`, { run_as: reader });
    expect(sheet.json.runs_as).toMatchObject({ name: 'Sheet', service: true });
    const ran = await runExtract(services, made.id, who['ana']!.teamId);
    expect(ran.last_status).toBe('ok');
    const [run] = await world.db.query<{ user_id: string }>("SELECT user_id FROM query_log WHERE source = 'extract' ORDER BY created_at DESC LIMIT 1");
    expect(run!.user_id).toBe(reader);
    // Back to its author: as if it had never been handed over.
    const back = await ana.req('PUT', `${BASE}/scheduled/extracts/${made.id}/run-as`, { run_as: 'author' });
    expect(back.json.runs_as).toBeNull();
    expect((await row('dataset_extracts', made.id)).run_as).toBeNull();
    const listed = (await scheduled()).extracts.find((e: { id: string }) => e.id === made.id);
    expect(listed).toMatchObject({ by: 'Ana', author_here: true, runs_as: null });
  });
});
