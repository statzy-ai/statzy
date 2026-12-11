import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { addAreaMember, createArea, deleteArea, setMember } from '../src/admin.js';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import { importTable } from '../src/imports.js';
import { MemoryResults } from '../src/results.js';
import { dashboardScope, dayOf, spanOf } from '../src/team-events.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, PASSWORD, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * A team's calendar (FEAT-13): editors and leads write what happened on which days; every member reads it; its time
 * charts get it with the page's data (never through a share link), and the assistant reads it. Ana leads demo/spain,
 * Luis is a viewer there; Eva edits demo/colombia.
 */

let world: World;
let app: Hono;
let ana: Principal;
const lead = new TestClient(() => app);
const viewer = new TestClient(() => app);
const other = new TestClient(() => app);
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const signIn = async (client: TestClient, email: string, team: string) => {
  await client.req('POST', '/api/auth/login', { email, password: PASSWORD });
  await client.req('POST', '/api/me/team', { team });
};

beforeAll(async () => {
  world = await buildWorld();
  world.services = { ...world.services, results: new MemoryResults() };
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  await signIn(lead, 'ana@demo.com', 'demo/spain');
  await signIn(viewer, 'luis@demo.com', 'demo/spain');
  await signIn(other, 'eva@demo.com', 'demo/colombia');
});

afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('days', () => {
  it('are real days written YYYY-MM-DD', () => {
    expect(dayOf('2026-02-28')).toBe('2026-02-28');
    expect(dayOf('2026-02-30')).toBeNull();
    expect(dayOf('28/02/2026')).toBeNull();
  });

  it('a page shows: its widest date range, or about a year back and a season ahead', () => {
    expect(spanOf({ period: { from: '2026-11-01', to: '2026-11-30', preset: 'last_month' }, other: { from: '2026-10-15', to: '2026-11-10' }, region: ['North'] })).toEqual({
      from: '2026-10-15',
      to: '2026-11-30',
    });
    expect(spanOf({}, new Date('2026-12-10T12:00:00Z'))).toEqual({ from: '2025-11-05', to: '2027-03-10' });
  });
});

describe('the calendar', () => {
  let launch = '';

  it('is written by editors and leads, in order of its days, and each change is in the activity log', async () => {
    const made = await lead.req('POST', '/api/events', { day: day(-3), label: '  App   launch ', kind: 'launch' });
    expect(made.json.event).toMatchObject({ day: day(-3), end_day: null, label: 'App launch', kind: 'launch', created_by: 'Ana' });
    launch = made.json.event.id;
    await lead.req('POST', '/api/events', { day: day(-10), end_day: day(-6), label: 'Winter sale', kind: 'campaign' });
    // An end on the same day is one day.
    expect((await lead.req('POST', '/api/events', { day: day(-20), end_day: day(-20), label: 'Server outage', kind: 'incident' })).json.event.end_day).toBeNull();
    const list = await viewer.req('GET', '/api/events');
    expect(list.json).toMatchObject({ can_edit: false });
    expect(list.json.events.map((e: { label: string }) => e.label)).toEqual(['Server outage', 'Winter sale', 'App launch']);
    const log = await world.db.query<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'event.%'");
    expect(log).toHaveLength(3);
  });

  it('lists the events that touch a span of days, or of one kind', async () => {
    const touching = await lead.req('GET', `/api/events?from=${day(-7)}&to=${day(-1)}`);
    expect(touching.json.events.map((e: { label: string }) => e.label)).toEqual(['Winter sale', 'App launch']);
    expect((await lead.req('GET', '/api/events?kind=incident')).json.events).toHaveLength(1);
    expect(await lead.req('GET', '/api/events?from=last+week')).toMatchObject({ status: 400, json: { code: 'event.bad_day' } });
  });

  it('refuses what is not an event, viewers writing, and other teams’ events', async () => {
    expect(await lead.req('POST', '/api/events', { day: '2026-02-30', label: 'x', kind: 'note' })).toMatchObject({ status: 400, json: { code: 'event.bad_day' } });
    expect(await lead.req('POST', '/api/events', { day: day(0), end_day: day(-1), label: 'x', kind: 'note' })).toMatchObject({ status: 400, json: { code: 'event.bad_end' } });
    expect(await lead.req('POST', '/api/events', { day: day(0), label: 'x'.repeat(81), kind: 'note' })).toMatchObject({ status: 400, json: { code: 'event.bad_label' } });
    expect(await lead.req('POST', '/api/events', { day: day(0), label: 'x', kind: 'party' })).toMatchObject({ status: 400, json: { code: 'event.bad_kind' } });
    expect(await viewer.req('POST', '/api/events', { day: day(0), label: 'x', kind: 'note' })).toMatchObject({ status: 403, json: { code: 'event.viewer' } });
    expect((await other.req('GET', '/api/events')).json.events).toEqual([]);
    expect(await other.req('DELETE', `/api/events/${launch}`)).toMatchObject({ status: 404, json: { code: 'event.not_found' } });
  });

  it('changes and deletes an event', async () => {
    const changed = await lead.req('PUT', `/api/events/${launch}`, { day: day(-2), label: 'App launch (iOS)', kind: 'launch' });
    expect(changed.json.event).toMatchObject({ id: launch, day: day(-2), label: 'App launch (iOS)' });
    expect((await lead.req('DELETE', `/api/events/${launch}`)).status).toBe(200);
    expect((await lead.req('GET', '/api/events')).json.events.map((e: { label: string }) => e.label)).not.toContain('App launch (iOS)');
  });

  it('is read by the assistant', async () => {
    const out = await new Workspace(world.services, ana).events({ from: day(-30), to: day(0) });
    expect(out.events).toEqual([
      { day: day(-20), label: 'Server outage', kind: 'incident' },
      { day: day(-10), end_day: day(-6), label: 'Winter sale', kind: 'campaign' },
    ]);
    expect((await new Workspace(world.services, ana).events({ from: day(1), to: day(2) })).note).toBe('No events in the calendar for these days.');
  });

  it('comes with a page’s data to its members, for the days it shows, and never through a share link', async () => {
    await importTable(world.db, world.files, world.services.pool, ana, {
      table: 'orders',
      fileName: 'orders.csv',
      header: ['day', 'n'],
      rows: [[day(-1), '4']],
      commaDecimals: false,
      replace: true,
    });
    const ws = new Workspace(world.services, ana);
    await ws.saveDataset({ name: 'orders_by_day', connection: 'files', sql: 'SELECT day, n FROM orders' });
    const boards = new Dashboards(world.services, ana);
    await boards.save({
      name: 'orders-board',
      doc: { title: 'Orders', data: { o: { dataset: 'orders_by_day' } }, html: '<section data-block="Orders"><pt-line-chart data="o" x="day" y="n" events="on"></pt-line-chart></section>' },
      source: 'mcp',
    });
    const data = await lead.req('GET', '/api/dashboards/orders-board/data?version=draft');
    expect(data.json.events).toEqual([
      { day: day(-20), end_day: null, label: 'Server outage', kind: 'incident' },
      { day: day(-10), end_day: day(-6), label: 'Winter sale', kind: 'campaign' },
    ]);
    // The page's own data, as a share link reads it, carries none.
    expect('events' in (await boards.data('orders-board', 'draft', {}))).toBe(false);
  });
});

describe('the events of an area', () => {
  // Eva edits demo/spain too, in its area sales; Luis reads it, in support; Ana leads it, in none.
  const eva = new TestClient(() => app);
  let sale = '';
  let ticket = '';
  const labels = (r: { json: { events: { label: string }[] } }) => r.json.events.map((e) => e.label);

  beforeAll(async () => {
    await setMember(world.db, { team: 'demo/spain', email: 'eva@demo.com', role: 'editor' });
    await createArea(world.db, { team: 'demo/spain', name: 'Sales', slug: 'sales' });
    await createArea(world.db, { team: 'demo/spain', name: 'Support', slug: 'support' });
    await addAreaMember(world.db, { team: 'demo/spain', area: 'sales', email: 'eva@demo.com' });
    await addAreaMember(world.db, { team: 'demo/spain', area: 'support', email: 'luis@demo.com' });
    await signIn(eva, 'eva@demo.com', 'demo/spain');
  });

  it('are noted by its members and the team’s leads, and read by them only', async () => {
    const made = await eva.req('POST', '/api/events', { day: day(-40), label: 'Spring sale', kind: 'campaign', area: 'sales' });
    expect(made.json.event).toMatchObject({ label: 'Spring sale', area: { id: 'sales', name: 'Sales' }, created_by: 'Eva' });
    sale = made.json.event.id;
    // An area she is not in, or none at all, is refused alike.
    expect(await eva.req('POST', '/api/events', { day: day(-40), label: 'x', kind: 'note', area: 'support' })).toMatchObject({ status: 400, json: { code: 'event.bad_area' } });
    expect(await eva.req('POST', '/api/events', { day: day(-40), label: 'x', kind: 'note', area: 'nowhere' })).toMatchObject({ status: 400, json: { code: 'event.bad_area' } });
    ticket = (await lead.req('POST', '/api/events', { day: day(-41), label: 'Ticket backlog', kind: 'incident', area: 'support' })).json.event.id;
    const log = await world.db.query<{ details: { area: string | null } }>("SELECT details FROM audit_log WHERE action = 'event.create' ORDER BY created_at DESC LIMIT 1");
    expect(log[0]?.details.area).toBe('support');

    const span = `?from=${day(-45)}&to=${day(-35)}`;
    const byLead = await lead.req('GET', `/api/events${span}`);
    expect(labels(byLead)).toEqual(['Ticket backlog', 'Spring sale']);
    expect(byLead.json.areas).toEqual([
      { id: 'sales', name: 'Sales' },
      { id: 'support', name: 'Support' },
    ]);
    const byEva = await eva.req('GET', `/api/events${span}`);
    expect(labels(byEva)).toEqual(['Spring sale']);
    expect(byEva.json.areas).toEqual([{ id: 'sales', name: 'Sales' }]);
    // A viewer reads their area's events, and notes none.
    const byLuis = await viewer.req('GET', `/api/events${span}`);
    expect(labels(byLuis)).toEqual(['Ticket backlog']);
    expect(byLuis.json.areas).toEqual([]);
  });

  it('are changed and deleted only by those who read them, and keep their area unless told', async () => {
    expect(await eva.req('PUT', `/api/events/${ticket}`, { day: day(-41), label: 'x', kind: 'note' })).toMatchObject({ status: 404, json: { code: 'event.not_found' } });
    expect(await eva.req('DELETE', `/api/events/${ticket}`)).toMatchObject({ status: 404, json: { code: 'event.not_found' } });
    const kept = await eva.req('PUT', `/api/events/${sale}`, { day: day(-39), label: 'Spring sale, day one', kind: 'campaign' });
    expect(kept.json.event).toMatchObject({ day: day(-39), area: { id: 'sales', name: 'Sales' } });
    expect(await eva.req('PUT', `/api/events/${sale}`, { day: day(-39), label: 'x', kind: 'campaign', area: 'support' })).toMatchObject({ status: 400, json: { code: 'event.bad_area' } });
    const team = await eva.req('PUT', `/api/events/${sale}`, { day: day(-39), label: 'Spring sale, day one', kind: 'campaign', area: null });
    expect(team.json.event.area).toBeNull();
    expect(labels(await viewer.req('GET', `/api/events?from=${day(-45)}&to=${day(-35)}`))).toEqual(['Ticket backlog', 'Spring sale, day one']);
    await eva.req('PUT', `/api/events/${sale}`, { day: day(-39), label: 'Spring sale, day one', kind: 'campaign', area: 'sales' });
  });

  it('are read by the assistant of those who read them, with their area', async () => {
    const luis = (await authenticate(world.db, world.tokens.luisSpain))!;
    const out = await new Workspace(world.services, luis).events({ from: day(-45), to: day(-35) });
    expect(out.events).toEqual([{ day: day(-41), label: 'Ticket backlog', kind: 'incident', area: 'Support' }]);
  });

  it('are marked on the area’s dashboards only, for those who read them; for an alert, when the area is its audience', async () => {
    const boards = new Dashboards(world.services, ana);
    const html = '<section data-block="Orders"><pt-line-chart data="o" x="day" y="n" events="on"></pt-line-chart></section>';
    await boards.save({ name: 'sales-board', doc: { title: 'Sales', data: { o: { dataset: 'orders_by_day' } }, html }, area: 'sales', source: 'mcp' });
    const onArea = await lead.req('GET', '/api/dashboards/sales-board/data?version=draft');
    expect((onArea.json.events ?? []).map((e: { label: string }) => e.label)).toContain('Spring sale, day one');
    expect((onArea.json.events ?? []).map((e: { label: string }) => e.label)).not.toContain('Ticket backlog');
    const elsewhere = await lead.req('GET', '/api/dashboards/orders-board/data?version=draft');
    expect((elsewhere.json.events ?? []).map((e: { label: string }) => e.label)).not.toContain('Spring sale, day one');

    const [area] = await world.db.query<{ id: string }>("SELECT id FROM areas WHERE team_id = $1 AND slug = 'sales'", [ana.teamId]);
    const luis = (await authenticate(world.db, world.tokens.luisSpain))!;
    expect(await dashboardScope(world.db, ana.teamId, 'sales-board', ana)).toEqual([area!.id]);
    expect(await dashboardScope(world.db, ana.teamId, 'sales-board', luis)).toEqual([]);
    expect(await dashboardScope(world.db, ana.teamId, 'orders-board', ana)).toEqual([]);
    // Unattended, while the dashboard is not published for its area: none.
    expect(await dashboardScope(world.db, ana.teamId, 'sales-board', null)).toEqual([]);
    await world.db.query("UPDATE dashboards SET visibility = 'area' WHERE slug = 'sales-board'");
    expect(await dashboardScope(world.db, ana.teamId, 'sales-board', null)).toEqual([area!.id]);
  });

  it('go to the whole team when their area is deleted, as its dashboards', async () => {
    await deleteArea(world.db, { team: 'demo/spain', area: 'support' });
    const byEva = await eva.req('GET', `/api/events?from=${day(-45)}&to=${day(-35)}`);
    expect(byEva.json.events.find((e: { label: string }) => e.label === 'Ticket backlog')).toMatchObject({ area: null });
  });
});
