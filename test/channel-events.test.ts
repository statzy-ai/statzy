import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hono } from 'hono';

/** What leaves for a channel: caught here instead of the network. */
const posted: { url: string; body: string }[] = [];
vi.mock('../src/outbound.js', async (original) => ({
  ...(await original<typeof import('../src/outbound.js')>()),
  outboundFetch: vi.fn(async (url: string, init: RequestInit) => {
    posted.push({ url: String(url), body: String(init.body) });
    return new Response('', { status: 200 });
  }),
}));

const { createApp } = await import('../src/app.js');
const { authenticate } = await import('../src/auth.js');
const { createToken, createUser, setMember } = await import('../src/admin.js');
const { addOrganizationAdmin } = await import('../src/access.js');
const { Dashboards } = await import('../src/dashboards/service.js');
const { runDueSchedules, Schedules } = await import('../src/schedules/service.js');
const { Workspace } = await import('../src/workspace.js');
const { setChecks } = await import('../src/dataset-checks.js');
const { channelEvent } = await import('../src/channel-queue.js');
const { channelEventJob, eventNotice } = await import('../src/channel-events.js');
const { runNextJob } = await import('../src/jobs.js');
const { buildWorld, DATASET, PASSWORD, sampleDashboard } = await import('./helpers.js');
const { TestClient } = await import('./support/http.js');

/**
 * What happens in a team, posted to the channels that hear of it on their own: picked per channel by a lead, about
 * a dashboard only while the whole team reads it, in the team's language, with what it is about as a webhook's data.
 * Ana leads demo/spain; Marta edits there.
 */

let world: Awaited<ReturnType<typeof buildWorld>>;
let app: Hono;
const ana = new TestClient(() => app);
const mailer = { send: async () => undefined };
/** What the checks of a dataset read: two rows. */
const CHECK_ROWS = [[2]];

beforeAll(async () => {
  world = await buildWorld({ rows: (sql) => (sql.includes('pt_rows') ? CHECK_ROWS : Array.from({ length: 3 }, (_, i) => [`campaign_${i}`, i * 10])) });
  await addOrganizationAdmin(world.db, { organization: 'demo', email: 'ana@demo.com' });
  await createUser(world.db, { email: 'marta@demo.com', name: 'Marta' });
  await setMember(world.db, { team: 'demo/spain', email: 'marta@demo.com', role: 'editor' });
  const ana0 = (await authenticate(world.db, world.tokens.anaSpain))!;
  await new Workspace(world.services, ana0).saveDataset(DATASET);
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  await ana.req('POST', '/api/auth/login', { email: 'ana@demo.com', password: PASSWORD });
  await ana.req('POST', '/api/me/team', { team: 'demo/spain' });
  await ana.req('PUT', '/api/admin/orgs/demo/channels', { allowed: true });
});

afterAll(async () => {
  await world?.db.close();
});

beforeEach(() => {
  posted.length = 0;
});

/** Posts the events waiting, as the server's loop does. */
async function drain() {
  const handler = channelEventJob();
  while (await runNextJob(world.db, world.services, handler));
}

/** Waits for what a request queued after answering (a comment's news goes after the answer). */
async function queued(n: number) {
  for (let i = 0; i < 100; i++) {
    const [row] = await world.db.query<{ n: number }>("SELECT count(*)::int AS n FROM jobs WHERE kind = 'channel_event' AND state = 'queued'");
    if (row!.n >= n) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('nothing was queued');
}

const bodies = () => posted.map((p) => JSON.parse(p.body) as Record<string, unknown>);

let hook = '';
let slack = '';

describe('the events of a channel', () => {
  it('are picked by a lead, checked, kept in their order and in the activity log', async () => {
    const refused = await ana.req('POST', '/api/admin/teams/demo/spain/channels', { name: 'Ops', kind: 'webhook', url: 'https://hooks.example.com/ops', events: ['dashboard.deleted'] });
    expect(refused.json.code).toBe('channel.events');
    const made = await ana.req('POST', '/api/admin/teams/demo/spain/channels', {
      name: 'Ops',
      kind: 'webhook',
      url: 'https://hooks.example.com/ops',
      events: ['dataset.checks_failed', 'dashboard.published'],
    });
    expect(made.json.events).toEqual(['dashboard.published', 'dataset.checks_failed']);
    hook = made.json.id;
    slack = (await ana.req('POST', '/api/admin/teams/demo/spain/channels', { name: 'Sales', kind: 'slack', url: 'https://hooks.slack.com/services/T/B/X' })).json.id;
    const changed = await ana.req('PUT', `/api/admin/teams/demo/spain/channels/${hook}`, { events: ['comment.created', 'dashboard.published', 'dataset.checks_failed', 'alert.firing'] });
    expect(changed.json.events).toEqual(['dashboard.published', 'comment.created', 'alert.firing', 'dataset.checks_failed']);
    // Changing its name alone keeps them.
    expect((await ana.req('PUT', `/api/admin/teams/demo/spain/channels/${hook}`, { name: 'Operations' })).json.events).toHaveLength(4);
    const list = await ana.req('GET', '/api/admin/teams/demo/spain/channels');
    expect(list.json.channels.map((c: { name: string; events: string[] }) => [c.name, c.events.length])).toEqual([
      ['Operations', 4],
      ['Sales', 0],
    ]);
    const log = await ana.req('GET', '/api/admin/teams/demo/spain/audit');
    expect(log.json.entries.find((e: { action: string }) => e.action === 'channel.update').details.events).toEqual(['dashboard.published', 'comment.created', 'alert.firing', 'dataset.checks_failed']);
  });
});

describe('what a channel hears of', () => {
  it('a dashboard published for the whole team, with who, which and its version as data; nothing for a private one', async () => {
    const ana0 = (await authenticate(world.db, world.tokens.anaSpain))!;
    const boards = new Dashboards(world.services, ana0);
    const saved = await boards.save({ name: 'sales', doc: sampleDashboard(), source: 'web' });
    await boards.publish('sales', 'team', saved.version);
    const own = await boards.save({ name: 'mine', doc: sampleDashboard(), source: 'web' });
    await boards.publish('mine', 'private', own.version);
    await drain();
    expect(posted.map((p) => p.url)).toEqual(['https://hooks.example.com/ops']);
    expect(bodies()[0]).toMatchObject({
      event: 'dashboard.published',
      team: 'demo/spain',
      team_name: 'Spain',
      dashboard: 'sales',
      title: 'Ana published “Sales”',
      url: 'http://127.0.0.1:4000/d/sales',
      data: { who: 'Ana', title: 'Sales', version: '1' },
    });
  });

  it('a comment on it, once the dashboard is the team’s; an edit is no news', async () => {
    const made = await ana.req('POST', '/api/dashboards/sales/comments', { block: 'Summary', body: 'Why so low?' });
    await queued(1);
    await drain();
    expect(bodies()).toMatchObject([{ event: 'comment.created', title: 'Ana commented on “Sales”', data: { who: 'Ana', title: 'Sales', block: 'Summary' } }]);
    expect(bodies()[0]!['url']).toMatch(/\/d\/sales\?comments=/);
    posted.length = 0;
    await ana.req('PATCH', `/api/dashboards/sales/comments/${made.json.thread.comments[0].id}`, { body: 'Why so low today?' });
    // Nothing waits: the edit queued nothing.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await drain();
    expect(posted).toEqual([]);
  });

  it('a comment on a dashboard that is no longer the whole team’s is not told', async () => {
    const ana0 = (await authenticate(world.db, world.tokens.anaSpain))!;
    const boards = new Dashboards(world.services, ana0);
    const own = await boards.save({ name: 'mine', doc: sampleDashboard(), source: 'web' });
    await boards.publish('mine', 'private', own.version);
    await ana.req('POST', '/api/dashboards/mine/comments', { block: 'Summary', body: 'Only for me' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await drain();
    expect(posted).toEqual([]);
  });

  it('a dataset whose checks stop holding, how many as data', async () => {
    const ana0 = (await authenticate(world.db, world.tokens.anaSpain))!;
    await setChecks(world.db, new Workspace(world.services, ana0), DATASET.name, [{ kind: 'rows', min: 5 }]);
    await drain();
    expect(bodies()).toMatchObject([
      { event: 'dataset.checks_failed', title: `1 check of the dataset ${DATASET.name} does not hold`, data: { dataset: DATASET.name, failed: '1' }, url: `http://127.0.0.1:4000/data/dataset/${DATASET.name}` },
    ]);
  });

  it('an alert on the team’s dashboard, with its figures, once: not again where the alert posts itself', async () => {
    const marta = (await authenticate(world.db, (await createToken(world.db, { team: 'demo/spain', email: 'marta@demo.com' })).token))!;
    const schedules = new Schedules(world.services, marta, mailer);
    const condition = { kind: 'threshold', figure: { source: 'sales', column: 'sales', aggregate: 'sum', label: 'Sales', format: 'num' }, op: 'at_least', value: 0 } as const;
    const made = await schedules.create('sales', { frequency: 'hourly', hour: 0, filters: { period: 'today' }, recipients: [], channels: [slack], condition });
    try {
      await runDueSchedules(world.services, mailer, new Date(new Date(made.next_run_at!).getTime() + 60_000));
      await drain();
      expect(posted.map((p) => p.url)).toEqual(['https://hooks.slack.com/services/T/B/X', 'https://hooks.example.com/ops']);
      const told = bodies()[1]!;
      expect(told).toMatchObject({ event: 'alert.firing', dashboard: 'sales', data: { title: 'Sales' } });
      expect(told['title']).toMatch(/^⚠ Sales is at or above 0/);
      expect((told['figures'] as unknown[]).length).toBeGreaterThan(0);
    } finally {
      await schedules.remove(made.id);
    }
    // The channel that hears of alerts and is also the alert's own gets it once.
    posted.length = 0;
    const both = await schedules.create('sales', { frequency: 'hourly', hour: 0, filters: { period: 'today' }, recipients: [], channels: [hook], condition });
    try {
      await runDueSchedules(world.services, mailer, new Date(new Date(both.next_run_at!).getTime() + 60_000));
      await drain();
      expect(posted.map((p) => p.url)).toEqual(['https://hooks.example.com/ops']);
    } finally {
      await schedules.remove(both.id);
    }
  });

  it('nothing once the organization turns channels off: not even queued', async () => {
    await ana.req('PUT', '/api/admin/orgs/demo/channels', { allowed: false });
    try {
      const [team] = await world.db.query<{ id: string }>("SELECT id FROM teams WHERE slug = 'spain'");
      await channelEvent(world.db, { teamId: team!.id, event: 'dashboard.published', href: '/d/sales', subject: { who: 'Ana', title: 'Sales', version: '2' }, dashboard: 'sales' });
      const [row] = await world.db.query<{ n: number }>("SELECT count(*)::int AS n FROM jobs WHERE kind = 'channel_event' AND state = 'queued'");
      expect(row!.n).toBe(0);
    } finally {
      await ana.req('PUT', '/api/admin/orgs/demo/channels', { allowed: true });
    }
  });
});

describe('the words of an event', () => {
  const team = { ref: 'demo/spain', name: 'España', publicUrl: 'https://bi.example.com/' };
  it('in the team’s language, a moment in its time zone', () => {
    const late = eventNotice({ event: 'dataset.late', href: '/data/dataset/orders', subject: { dataset: 'orders', newest: '2026-12-01T09:30:00.000Z' } }, team, { locale: 'es-ES', timeZone: 'Europe/Madrid' });
    expect(late).toMatchObject({ title: 'Los datos de orders van atrasados: llegan hasta 1 dic 2026, 10:30', open: 'Abrir en Statzy', footer: 'Statzy · España', url: 'https://bi.example.com/data/dataset/orders' });
    expect(eventNotice({ event: 'dataset.schema_changed', href: '/x', subject: { dataset: 'orders', missing: 'total', failed: '' } }, team, { locale: 'fr-FR', timeZone: 'UTC' }).title).toBe(
      'Le jeu de données orders a perdu la ou les colonnes total',
    );
    expect(eventNotice({ event: 'dataset.schema_changed', href: '/x', subject: { dataset: 'orders', missing: '', failed: '1' } }, team, { locale: 'pt-BR', timeZone: 'UTC' }).title).toBe('O dataset orders já não é executado');
  });

  it('a delivery that stopped says why, as its email does', () => {
    const notice = eventNotice({ event: 'schedule.paused', href: '/d/sales', subject: { what: 'delivery', title: 'Sales', error: 'owner_left' } }, team, { locale: 'en-US', timeZone: 'UTC' });
    expect(notice.title).toBe('“Sales” stopped');
    expect(notice.lines).toEqual(['The delivery of the dashboard “Sales” by email stopped by itself: whoever scheduled it left the team.']);
  });
});
