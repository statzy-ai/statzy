import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import type { ModelCall } from '../src/ai/agent.js';
import { Conversations } from '../src/ai/conversations.js';
import { saveAiSettings } from '../src/ai/registry.js';
import { runDueMonthlyChecks } from '../src/eval-monthly.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, PASSWORD, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * The monthly check of the assistant (FEAT-16): a lead turns it on, and on the first of each month the team's
 * verified answers are asked again as them, with the model its analyses use; the leads are told in the bell how many
 * came back the same. Ana leads demo/spain; Luis is a viewer there.
 */

let world: World;
let app: Hono;
let ana: Principal;
const QUERY = 'SELECT campaign, count() AS sales FROM orders GROUP BY campaign';
const reply = (content: unknown[], stop: string) =>
  ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop, stop_sequence: null, stop_details: null, usage: { input_tokens: 100, output_tokens: 20 } }) as unknown as BetaMessage;
const answer = { conclusion: 'campaign_6 sold the most in October 2026: 60 sales.', findings: [{ text: 'campaign_6 has 60 sales.', confidence: 'confirmed', evidence: ['E1'] }], ruled_out: [], unverified: [], next_step: '', visuals: [] };

/** Reads the data, then answers citing it. */
const model: ModelCall = async (params) => {
  const asked = JSON.stringify(params.messages.at(-1));
  if (!asked.includes('Evidence E1')) return reply([{ type: 'tool_use', id: `toolu_${Math.random()}`, name: 'run_query', input: { sql: QUERY } }], 'tool_use');
  return reply([{ type: 'tool_use', id: `toolu_${Math.random()}`, name: 'submit_analysis', input: answer }], 'tool_use');
};
const ai = { model: () => model };

const lead = new TestClient(() => app);
const viewer = new TestClient(() => app);
let ref = '';
const DAY = 24 * 60 * 60_000;
/** A moment in a month after this one, `n` months on. */
const monthsOn = (n: number) => new Date(Date.now() + n * 32 * DAY);

const told = (userId: string) =>
  world.db.query<{ subject: Record<string, string> }>("SELECT subject FROM notifications WHERE user_id = $1 AND kind = 'assistant.checks' ORDER BY created_at", [userId]);

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US', ai: { model: () => model } }).app as unknown as Hono;
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  await new Workspace(world.services, ana).saveDataset(DATASET);
  await saveAiSettings(world.db, world.services.pool.box, { organizationId: ana.organizationId, userId: ana.userId, apiKey: 'sk-ant-test-0123456789abcdef' });
  await lead.req('POST', '/api/auth/login', { email: 'ana@demo.com', password: PASSWORD });
  await lead.req('POST', '/api/me/team', { team: 'demo/spain' });
  await viewer.req('POST', '/api/auth/login', { email: 'luis@demo.com', password: PASSWORD });
  await viewer.req('POST', '/api/me/team', { team: 'demo/spain' });
  // A shared reference question whose answer cites E1: sales per campaign.
  const mine = new Conversations(world.db, ana);
  const c = await mine.create({ model: 'claude-opus-5-5', dashboardId: null, mode: 'analysis' });
  ref = c.id;
  await mine.update(ref, { title: 'Top campaign in October 2026' });
  await mine.append(ref, 1, [
    { role: 'user', content: [{ type: 'text', text: 'Which campaign sold the most in October 2026?' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_ref', name: 'submit_analysis', input: answer }] },
  ]);
  await world.db.query(`INSERT INTO conversation_evidence (conversation_id, id, turn, tool, input, columns, rows, truncated) VALUES ($1, 'E1', 1, 'run_query', '{}', $2, $3, false)`, [
    ref,
    JSON.stringify([
      { name: 'campaign', type: 'String' },
      { name: 'sales', type: 'UInt64' },
    ]),
    JSON.stringify([['campaign_6', 60]]),
  ]);
  await mine.share(ref, true);
  await lead.req('POST', `/api/chat/${ref}/reference`, { reference: true });
});

afterAll(async () => {
  await world?.db.close();
});

const verify = (value: number) => lead.req('PUT', `/api/chat/${ref}/expected`, { figures: [{ label: 'campaign_6 · sales', value, tolerance: 1 }], fixed_period: true });

describe('turning the monthly check on', () => {
  it('needs a verified answer, and someone who manages the team', async () => {
    expect(await lead.req('PUT', '/api/admin/teams/demo/spain/evals/monthly', { on: true })).toMatchObject({ status: 400, json: { code: 'eval.no_verified' } });
    expect((await viewer.req('PUT', '/api/admin/teams/demo/spain/evals/monthly', { on: true })).status).toBe(404);
    await verify(60);
    const on = await lead.req('PUT', '/api/admin/teams/demo/spain/evals/monthly', { on: true });
    expect(on.json.monthly).toEqual({ on: true, by: ana.userName, last_run_at: null });
    expect((await lead.req('GET', '/api/admin/teams/demo/spain/evals')).json.monthly).toEqual({ on: true, by: ana.userName, last_run_at: null });
    const log = await world.db.query<{ action: string }>("SELECT action FROM audit_log WHERE action = 'eval.monthly'");
    expect(log).toHaveLength(1);
  });

  it('cannot be started by hand from the evaluations route', async () => {
    const view = await lead.req('GET', '/api/admin/teams/demo/spain/evals');
    const started = await lead.req('POST', '/api/admin/teams/demo/spain/evals', { model_id: view.json.analysis_model ?? view.json.models[0].id, repeats: 1, reason: 'monthly' });
    expect(started.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const [run] = await world.db.query<{ reason: string }>('SELECT reason FROM eval_runs WHERE id = $1', [started.json.id]);
    expect(run!.reason).toBe('model');
    // Let it finish before the monthly ones.
    for (let i = 0; i < 200; i++) {
      const [r] = await world.db.query<{ finished_at: Date | null }>('SELECT finished_at FROM eval_runs WHERE id = $1', [started.json.id]);
      if (r!.finished_at) break;
      await new Promise((res) => setTimeout(res, 50));
    }
  });
});

describe('the first of each month', () => {
  it('does not run in the month it was turned on', async () => {
    expect(await runDueMonthlyChecks(world.services, ai)).toBe(0);
  });

  it('asks the verified answers again, once a month, and tells the leads how they came back', async () => {
    const next = monthsOn(1);
    expect(await runDueMonthlyChecks(world.services, ai, next)).toBe(1);
    // The same month again: already ran.
    expect(await runDueMonthlyChecks(world.services, ai, next)).toBe(0);
    const runs = await world.db.query<{ reason: string; cases: number; started_by: string; finished_at: Date | null }>("SELECT reason, cases, started_by, finished_at FROM eval_runs WHERE reason = 'monthly'");
    expect(runs).toEqual([{ reason: 'monthly', cases: 1, started_by: ana.userId, finished_at: expect.any(Date) }]);
    expect((await told(ana.userId)).map((n) => n.subject)).toEqual([
      { href: '/admin/t/demo/spain?tab=evals', state: 'same', model: expect.any(String), unchanged: '1', verified: '1' },
    ]);
    const view = await lead.req('GET', '/api/admin/teams/demo/spain/evals');
    expect(view.json.runs[0]).toMatchObject({ reason: 'monthly', verified: 1, unchanged: 1 });
    expect(view.json.monthly.last_run_at).toBe(next.toISOString());
  });

  it('says when the figures differ', async () => {
    await verify(70);
    expect(await runDueMonthlyChecks(world.services, ai, monthsOn(2))).toBe(1);
    expect((await told(ana.userId)).at(-1)!.subject).toMatchObject({ state: 'differs', unchanged: '0', verified: '1' });
  });

  it('turns itself off when whoever turned it on no longer manages the team, and the leads are told', async () => {
    const luis = (await authenticate(world.db, world.tokens.luisSpain))!;
    await world.db.query("UPDATE team_members SET role = 'lead' WHERE user_id = $1 AND team_id = $2", [luis.userId, luis.teamId]);
    expect((await viewer.req('PUT', '/api/admin/teams/demo/spain/evals/monthly', { on: true })).json.monthly).toMatchObject({ on: true, by: luis.userName });
    await world.db.query("UPDATE team_members SET role = 'viewer' WHERE user_id = $1 AND team_id = $2", [luis.userId, luis.teamId]);
    expect(await runDueMonthlyChecks(world.services, ai, monthsOn(3))).toBe(0);
    expect((await told(ana.userId)).at(-1)!.subject).toEqual({ href: '/admin/t/demo/spain?tab=evals', state: 'off' });
    expect((await lead.req('GET', '/api/admin/teams/demo/spain/evals')).json.monthly).toEqual({ on: false, by: null, last_run_at: null });
  });

  it('does not run once the month’s assistant budget is spent, and says so', async () => {
    await lead.req('PUT', '/api/admin/teams/demo/spain/evals/monthly', { on: true });
    await world.db.query('UPDATE eval_monthly SET turned_on_at = $1', [monthsOn(3)]);
    await world.db.query('UPDATE teams SET ai_monthly_limit_usd = 0 WHERE id = $1', [ana.teamId]);
    expect(await runDueMonthlyChecks(world.services, ai, monthsOn(4))).toBe(0);
    expect((await told(ana.userId)).at(-1)!.subject).toMatchObject({ state: 'budget' });
  });
});
