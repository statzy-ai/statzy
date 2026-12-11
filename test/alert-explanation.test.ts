import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { ModelCall } from '../src/ai/agent.js';
import { saveAiSettings } from '../src/ai/registry.js';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import type { DashboardDoc } from '../src/dashboards/validate.js';
import type { Mailer, MailMessage } from '../src/mail.js';
import { parseCondition, type AlertCondition, type FigureRef } from '../src/schedules/alerts.js';
import { explainQuestion } from '../src/schedules/explain.js';
import { runDueSchedules, Schedules } from '../src/schedules/service.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, type World } from './helpers.js';

/**
 * The assistant's explanation of an alert that fired (FEAT-5): one analysis as whoever set the alert, at most once a
 * day, its conclusion and findings under the alert for the team's members who read the data as they do, and a link
 * to the investigation for them alone. Ana leads demo/spain and sets the alert; Luis, a viewer, gets it too.
 */

let world: World;
let ana: Principal;
let rows: () => unknown[][] = () => [];
const outbox: MailMessage[] = [];
const mailer: Mailer = { send: async (m) => void outbox.push(m) };
/** The questions the model was asked, one per analysis. */
const asked: string[] = [];
const reply = (content: unknown[], stop: string) =>
  ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop, stop_sequence: null, stop_details: null, usage: { input_tokens: 100, output_tokens: 20 } }) as unknown as BetaMessage;
const answer = {
  conclusion: 'Orders jumped on 2026-10-31 because of the Black Friday campaign.',
  findings: [{ text: 'Most of the rise came from one day: 190 orders on 2026-10-31.', confidence: 'confirmed', evidence: ['E1'] }],
  ruled_out: [],
  unverified: [],
  next_step: '',
  visuals: [],
};
/** Reads the data, then answers citing it. */
const model: ModelCall = async (params) => {
  const last = JSON.stringify(params.messages.at(-1));
  // The first call of an analysis: what it was asked.
  if (!JSON.stringify(params.messages).includes('Evidence E1')) asked.push(JSON.stringify(params.messages));
  if (!last.includes('Evidence E1')) return reply([{ type: 'tool_use', id: `toolu_${Math.random()}`, name: 'run_query', input: { sql: 'SELECT campaign, sum(sales) AS sales FROM orders GROUP BY campaign' } }], 'tool_use');
  return reply([{ type: 'tool_use', id: `toolu_${Math.random()}`, name: 'submit_analysis', input: answer }], 'tool_use');
};

const day = (n: number) => new Date(Date.parse('2026-10-01T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
/** Thirty quiet days around 100, then the last one. */
const daily = (last: number) => () => [...Array.from({ length: 30 }, (_, i) => 100 + ((i * 7) % 11) - 5), last].map((v, i) => [day(i), v]);

let id = '';
const runNext = async () => {
  const [row] = await world.db.query<{ next_run_at: Date }>('SELECT next_run_at FROM dashboard_schedules WHERE id = $1', [id]);
  outbox.length = 0;
  await runDueSchedules(world.services, mailer, new Date(new Date(row!.next_run_at).getTime() + 60_000), undefined, { model: () => model });
};
const mailTo = (email: string) => outbox.find((m) => m.to === email)!;

beforeAll(async () => {
  world = await buildWorld({ rows: () => rows() });
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  await saveAiSettings(world.db, world.services.pool.box, { organizationId: ana.organizationId, userId: ana.userId, apiKey: 'sk-ant-test-0123456789abcdef' });
  await new Workspace(world.services, ana).saveDataset(DATASET);
  const boards = new Dashboards(world.services, ana);
  const doc = {
    title: 'Campaigns',
    data: { sales: { dataset: DATASET.name } },
    // The stand-in database answers two columns, campaign and sales: here, a day and its orders.
    html: '<section data-block="A"><div class="kpis"><pt-sparkline label="Daily orders" data="sales" x="campaign" y="sales" format="int"></pt-sparkline></div></section>',
  };
  const saved = await boards.save({ name: 'campaigns', doc, source: 'web' });
  await boards.publish('campaigns', 'team', saved.version);
  rows = daily(101);
  const schedules = new Schedules(world.services, ana, mailer);
  const page = await schedules.forDashboard('campaigns');
  expect(page.summaries).toBe(true);
  const figure = (page.figures as FigureRef[])[0]!;
  const made = await schedules.create('campaigns', {
    frequency: 'daily',
    hour: 7,
    filters: {},
    recipients: ['ana@demo.com', 'luis@demo.com'],
    condition: { kind: 'unusual', figure, repeat: true, explain: true } satisfies Partial<AlertCondition>,
  });
  id = made.id;
  expect(made.condition).toMatchObject({ kind: 'unusual', explain: true });
});

afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('the explanation of an alert', () => {
  it('is only for what moves: a threshold or a match never asks for one', () => {
    const doc = { title: 'x', data: { s: { dataset: 'd' } }, html: '<pt-kpi data="s" value="v"></pt-kpi>' } as unknown as DashboardDoc;
    const figure = { source: 's', column: 'v', aggregate: 'sum', label: null, format: null, order: null };
    expect(parseCondition(doc, { kind: 'threshold', figure, op: 'below', value: 1, explain: true })).not.toHaveProperty('explain');
  });

  it('is not asked while the alert is quiet', async () => {
    await runNext();
    expect(outbox).toEqual([]);
    expect(asked).toEqual([]);
    expect(await world.db.query("SELECT 1 FROM notifications WHERE kind = 'alert.fired'")).toEqual([]);
  });

  it('goes under the alert when it fires, with the link to its investigation for whoever set it', async () => {
    rows = daily(190);
    await runNext();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('An alert on the dashboard \\"Campaigns\\" (campaigns) fired');
    expect(asked[0]).toContain('Daily orders: 190 on 2026-10-31');
    const mine = mailTo('ana@demo.com');
    expect(mine.text).toContain('What the assistant found\nOrders jumped on 2026-10-31 because of the Black Friday campaign.\n- Most of the rise came from one day');
    const [conv] = await world.db.query<{ id: string; mode: string; user_id: string }>("SELECT id, mode, user_id FROM conversations WHERE mode = 'analysis'");
    expect(conv).toMatchObject({ mode: 'analysis', user_id: ana.userId });
    expect(mine.text).toContain(`Open its investigation: http://127.0.0.1:4000/analysis?chat=${conv!.id}`);
    expect(mine.html).toContain('What the assistant found');
    // Luis reads the team's data as Ana does: the explanation, but not her conversation.
    const his = mailTo('luis@demo.com');
    expect(his.text).toContain('Orders jumped on 2026-10-31');
    expect(his.text).not.toContain('Open its investigation');
    // In the bell of both, with the alert's sentence, leading to the dashboard.
    const bells = await world.db.query<{ email: string; subject: Record<string, string> }>(
      "SELECT u.email, n.subject FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind = 'alert.fired' ORDER BY u.email",
    );
    expect(bells.map((b) => b.email)).toEqual(['ana@demo.com', 'luis@demo.com']);
    expect(bells[0]!.subject).toEqual({ href: '/d/campaigns', title: 'Campaigns', sentence: expect.stringContaining('Daily orders') });
  });

  it('is asked at most once a day: the alert that fires again goes without it', async () => {
    await runNext();
    expect(outbox).toHaveLength(2);
    expect(mailTo('ana@demo.com').text).not.toContain('What the assistant found');
    expect(asked).toHaveLength(1);
    // A day later, it is asked again.
    await world.db.query("UPDATE dashboard_schedules SET explained_at = now() - interval '1 day' WHERE id = $1", [id]);
    await runNext();
    expect(asked).toHaveLength(2);
    expect(mailTo('ana@demo.com').text).toContain('What the assistant found');
  });

  it('asks what fired, as the email says it, with the recipe a person gets', () => {
    const q = explainQuestion({
      title: 'Shop',
      slug: 'shop',
      alert: {
        event: 'firing',
        condition: { kind: 'change', figure: { source: 'totals', column: 'revenue', aggregate: 'first', label: 'Revenue', format: 'num', order: null, compare: 'prev' }, direction: 'down', percent: 20, repeat: false, recovery: true },
        check: { values: [], holds: true, difference: null, limit: '20.0%', findings: [{ figure: 0, kind: 'change', fired: true, latest: '80', change: '▼ 20.0%', against: 'previous', previous: '100' }] },
        sources: {},
      },
    });
    expect(q).toContain('An alert on the dashboard "Shop" (shop) fired:');
    expect(q).toContain('- Revenue: 80');
    expect(q).toContain('check the team’s calendar');
  });
});
