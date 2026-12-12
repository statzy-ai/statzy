import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BetaMessage, BetaMessageParam, BetaMessageStreamParams, BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { authenticate, type Principal } from '../src/auth.js';
import { runTurn, type ChatEvent, type HelperModel, type ModelCall, type ToolBox } from '../src/ai/agent.js';
import { Conversations, type ConversationRow } from '../src/ai/conversations.js';
import { DELEGATE, EXPLORE_BUDGET, helperBudget, helperEvidence, helperResult, parseDelegate } from '../src/ai/delegate.js';
import { buildWorld, type World } from './helpers.js';

/**
 * Helpers for side questions: the assistant hands a question to a helper that
 * explores on its own with the reading tools, and reports back. What the
 * helper reads is evidence of the conversation; what it spends counts in the
 * answer's budget and is kept as a trace.
 */

let world: World;
let ana: Principal;

beforeAll(async () => {
  world = await buildWorld();
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
});

afterAll(async () => {
  await world?.db.close();
});

const tool = (name: string): BetaTool => ({ name, description: name, input_schema: { type: 'object', properties: {} } });

/** The platform's tools as the loop sees them: reading ones and one that writes. */
function toolBox(calls: { name: string; input: unknown }[]): () => Promise<ToolBox> {
  return async () => ({
    tools: [tool('list_tables'), tool('run_query'), tool('save_dashboard')],
    async call(name, input) {
      calls.push({ name, input });
      if (name === 'run_query') return { text: JSON.stringify({ columns: [{ name: 'n', type: 'Int64' }], rows: [[42]] }), isError: false };
      return { text: '[]', isError: false };
    },
    async close() {},
  });
}

let ids = 0;
function message(params: BetaMessageStreamParams, content: unknown[], stop: string): BetaMessage {
  ids += 1;
  return {
    id: `msg_${ids}`,
    type: 'message',
    role: 'assistant',
    model: params.model,
    content,
    stop_reason: stop,
    stop_sequence: null,
    context_management: null,
    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  } as unknown as BetaMessage;
}

const isHelper = (params: BetaMessageStreamParams) => JSON.stringify(params.system).includes('You are a helper of a data assistant');
const hasResults = (messages: BetaMessageParam[]) =>
  messages.some((m) => Array.isArray(m.content) && m.content.some((b) => (b as { type: string }).type === 'tool_result'));

interface Script {
  /** The delegate calls the assistant makes in its first step. */
  delegates: unknown[];
  /** The helper keeps reading instead of reporting. */
  helperNeverReports?: boolean;
}

/** A model that hands questions on in its first step and answers in its second; its helpers read once and report. */
function scripted(script: Script, seen: { assistant: BetaMessageStreamParams[]; helper: BetaMessageStreamParams[] }): ModelCall {
  return async (params) => {
    const copy = JSON.parse(JSON.stringify(params)) as BetaMessageStreamParams;
    if (isHelper(params)) {
      seen.helper.push(copy);
      if (!script.helperNeverReports && hasResults(params.messages)) return message(params, [{ type: 'text', text: 'There are 42 orders (E?).' }], 'end_turn');
      return message(
        params,
        [
          { type: 'text', text: 'Counting.' },
          { type: 'tool_use', id: `toolu_h${ids}a`, name: 'run_query', input: { sql: 'SELECT count() FROM orders' } },
          { type: 'tool_use', id: `toolu_h${ids}b`, name: 'save_dashboard', input: { name: 'x' } },
        ],
        'tool_use',
      );
    }
    seen.assistant.push(copy);
    if (hasResults(params.messages) || !script.delegates.length) return message(params, [{ type: 'text', text: 'Done.' }], 'end_turn');
    return message(
      params,
      script.delegates.map((input, i) => ({ type: 'tool_use', id: `toolu_d${i}`, name: DELEGATE, input })),
      'tool_use',
    );
  };
}

async function turn(
  conv: ConversationRow,
  script: Script,
  options: { helper?: boolean; text?: string; context?: string } = {},
): Promise<{ events: ChatEvent[]; seen: { assistant: BetaMessageStreamParams[]; helper: BetaMessageStreamParams[] }; calls: { name: string; input: unknown }[] }> {
  const seen = { assistant: [] as BetaMessageStreamParams[], helper: [] as BetaMessageStreamParams[] };
  const calls: { name: string; input: unknown }[] = [];
  const model = scripted(script, seen);
  const helper: HelperModel = { model, modelName: 'claude-haiku-5-5' };
  const events: ChatEvent[] = [];
  await runTurn(
    {
      services: world.services,
      who: ana,
      conversations: new Conversations(world.db, ana),
      model,
      retryDelay: () => 0,
      toolBox: toolBox(calls),
      ...(options.helper === false ? {} : { helper }),
    },
    { conversation: conv, text: options.text ?? 'Where are the orders?', ...(options.context ? { context: options.context } : {}) },
    (e) => events.push(e),
    new AbortController().signal,
  );
  return { events, seen, calls };
}

const toolNames = (p: BetaMessageStreamParams) => (p.tools ?? []).map((t) => (t as { name: string }).name);

describe('a delegate call', () => {
  it('is checked, and a helper gets at most its own budget and what the answer has left', () => {
    expect(parseDelegate({ task: '  Count the orders  ' })).toEqual({ task: 'Count the orders' });
    expect(parseDelegate({ task: '' })).toHaveProperty('error');
    expect(parseDelegate({ task: 'x', budget: { usd: 5 } })).toHaveProperty('error');
    expect(parseDelegate({ task: 'x', more: 1 })).toHaveProperty('error');
    expect(helperBudget(undefined, { usd: 10, seconds: 1000 })).toEqual(EXPLORE_BUDGET);
    expect(helperBudget({ steps: 3, usd: 0.1 }, { usd: 10, seconds: 1000 })).toEqual({ steps: 3, usd: 0.1, seconds: EXPLORE_BUDGET.seconds });
    expect(helperBudget(undefined, { usd: 0.05, seconds: 30 })).toEqual({ steps: EXPLORE_BUDGET.steps, usd: 0.05, seconds: 30 });
    expect(helperBudget(undefined, { usd: 0.01, seconds: 1000 })).toBeNull();
    expect(helperBudget(undefined, { usd: 1, seconds: 5 })).toBeNull();
  });

  it('tells the assistant what the helper kept, which the transcript reads back', () => {
    const base = { steps: 2, usd: 0.01, seconds: 3, tools: {} };
    const done = helperResult({ ...base, report: 'Found it.', evidence: ['E3', 'E4'], outcome: 'done' });
    expect(done.isError).toBe(false);
    expect(helperEvidence(done.text)).toEqual(['E3', 'E4']);
    expect(done.text).toContain('Found it.');
    const none = helperResult({ ...base, report: 'Nothing there.', evidence: [], outcome: 'budget' });
    expect(helperEvidence(none.text)).toEqual([]);
    expect(none.text).toMatch(/kept no evidence/);
    expect(none.text).toMatch(/used up its budget/);
    expect(helperResult({ ...base, report: '', evidence: [], outcome: 'error', error: 'boom' })).toMatchObject({ isError: true });
    expect(helperResult({ ...base, report: 'x', evidence: ['E1'], outcome: 'stopped' })).toEqual({ text: 'Stopped.', isError: true });
  });
});

describe('helpers for side questions', () => {
  it('are offered only when the organization lets the assistant delegate, and never in the creation wizard', async () => {
    const conversations = new Conversations(world.db, ana);
    const off = await turn(await conversations.create({ model: 'claude-opus-5-5', dashboardId: null }), { delegates: [] }, { helper: false });
    expect(toolNames(off.seen.assistant[0]!)).not.toContain(DELEGATE);
    const on = await turn(await conversations.create({ model: 'claude-opus-5-5', dashboardId: null }), { delegates: [] });
    expect(toolNames(on.seen.assistant[0]!)).toContain(DELEGATE);
    const analysis = await turn(await conversations.create({ model: 'claude-opus-5-5', dashboardId: null, mode: 'analysis' }), { delegates: [] });
    expect(toolNames(analysis.seen.assistant[0]!)).toContain(DELEGATE);
    const wizard = await turn(await conversations.create({ model: 'claude-opus-5-5', dashboardId: null, mode: 'create' }), { delegates: [] });
    expect(toolNames(wizard.seen.assistant[0]!)).not.toContain(DELEGATE);
  });

  it('explore side by side with the reading tools only, keep evidence in the conversation and report back', async () => {
    const conversations = new Conversations(world.db, ana);
    const conv = await conversations.create({ model: 'claude-opus-5-5', dashboardId: null });
    const { events, seen, calls } = await turn(
      conv,
      { delegates: [{ task: 'Count the orders in 2026.' }, { task: 'Count the returns in 2026.', budget: { steps: 4 } }] },
      { context: 'Context from the web app:\n- Today is 2026-12-12.' },
    );
    expect(events.filter((e) => e.type === 'error')).toEqual([]);

    // Each helper: its own context, the question and what the platform said; the reading tools, with neither writing nor handing on.
    expect(seen.helper).toHaveLength(4);
    const first = seen.helper.find((p) => JSON.stringify(p.messages[0]).includes('Count the orders'))!;
    expect(first.model).toBe('claude-haiku-5-5');
    expect(first.messages).toHaveLength(2);
    expect(first.messages[1]).toEqual({ role: 'system', content: 'Context from the web app:\n- Today is 2026-12-12.' });
    expect(toolNames(first)).toEqual(['list_tables', 'run_query']);
    // A write it asks for anyway is refused, not run.
    expect(calls.map((c) => c.name).sort()).toEqual(['run_query', 'run_query']);
    const refused = seen.helper.flatMap((p) => p.messages).flatMap((m) => (Array.isArray(m.content) ? m.content : [])) as { type: string; content?: unknown; is_error?: boolean }[];
    expect(refused.some((b) => b.type === 'tool_result' && b.is_error && String(b.content).includes('not available to a helper'))).toBe(true);

    // What they read is evidence of the conversation, named to the assistant and to the web app.
    const evidence = await world.db.query<{ id: string; tool: string }>('SELECT id, tool FROM conversation_evidence WHERE conversation_id = $1 ORDER BY id', [conv.id]);
    expect(evidence.map((e) => e.id)).toEqual(['E1', 'E2']);
    const done = events.filter((e): e is Extract<ChatEvent, { type: 'tool_done' }> => e.type === 'tool_done');
    expect(done.map((e) => e.kept?.length)).toEqual([1, 1]);
    expect(done.map((e) => e.task)).toEqual(['Count the orders in 2026.', 'Count the returns in 2026.']);
    const results = seen.assistant[1]!.messages.at(-1)!.content as { type: string; content: string }[];
    expect(results.map((r) => helperEvidence(r.content)).flat().sort()).toEqual(['E1', 'E2']);
    expect(results[0]!.content).toContain('There are 42 orders');

    // A row per helper for the trace, and what they spent counted as exploring.
    const trace = await world.db.query<{ task: string; model: string; outcome: string; steps: number; evidence: string[]; tools: Record<string, number> }>(
      'SELECT task, model, outcome, steps, evidence, tools FROM conversation_delegations WHERE conversation_id = $1 ORDER BY task',
      [conv.id],
    );
    expect(trace).toHaveLength(2);
    expect(trace[0]).toMatchObject({ task: 'Count the orders in 2026.', model: 'claude-haiku-5-5', outcome: 'done', steps: 2, tools: { run_query: 1, save_dashboard: 1 } });
    const usage = await world.db.query<{ purpose: string; n: number }>(
      'SELECT purpose, count(*)::int AS n FROM ai_usage WHERE conversation_id = $1 GROUP BY purpose ORDER BY purpose',
      [conv.id],
    );
    expect(usage).toEqual([
      { purpose: 'build', n: 2 },
      { purpose: 'explore', n: 4 },
    ]);
    const [audit] = await world.db.query<{ details: { delegations?: number; usd: number } }>(
      "SELECT details FROM audit_log WHERE target = $1 AND action = 'ai.question' ORDER BY created_at DESC LIMIT 1",
      [conv.id],
    );
    expect(audit!.details.delegations).toBe(2);

    // Read again, each step shows its question and the evidence its helper kept.
    const items = await conversations.transcript(conv.id);
    const steps = items.filter((i): i is Extract<typeof i, { kind: 'tool' }> => i.kind === 'tool' && i.name === DELEGATE);
    expect(steps.map((s) => s.task)).toEqual(['Count the orders in 2026.', 'Count the returns in 2026.']);
    expect(steps.flatMap((s) => s.kept ?? []).sort()).toEqual(['E1', 'E2']);
  });

  it('stay in the trace of an analysis branched after them', async () => {
    const conversations = new Conversations(world.db, ana);
    const conv = await conversations.create({ model: 'claude-opus-5-5', dashboardId: null, mode: 'analysis' });
    await turn(conv, { delegates: [{ task: 'Count the orders.' }] });
    await turn(await conversations.get(conv.id), { delegates: [] }, { text: 'And then?' });
    const copy = await conversations.fork(conv.id, 2);
    const copied = await world.db.query<{ turn: number }>('SELECT turn FROM conversation_delegations WHERE conversation_id = $1', [copy]);
    expect(copied).toEqual([{ turn: 1 }]);
  });

  it('start at most three in one answer', async () => {
    const conv = await new Conversations(world.db, ana).create({ model: 'claude-opus-5-5', dashboardId: null });
    const { seen } = await turn(conv, { delegates: [1, 2, 3, 4].map((n) => ({ task: `Question ${n}` })) });
    const results = seen.assistant[1]!.messages.at(-1)!.content as { content: string; is_error?: boolean }[];
    expect(results.filter((r) => r.is_error).map((r) => r.content)).toEqual(['At most 3 helpers per answer: go on yourself.']);
    const trace = await world.db.query('SELECT 1 FROM conversation_delegations WHERE conversation_id = $1', [conv.id]);
    expect(trace).toHaveLength(3);
  });

  it('report what they have when their steps run out', async () => {
    const conv = await new Conversations(world.db, ana).create({ model: 'claude-opus-5-5', dashboardId: null });
    const { seen } = await turn(conv, { delegates: [{ task: 'Look everywhere.', budget: { steps: 1 } }], helperNeverReports: true });
    // One step, then one last call told to report, whose tool calls are not run.
    expect(seen.helper).toHaveLength(2);
    expect(JSON.stringify(seen.helper[1]!.messages.at(-1))).toContain('Your budget is spent');
    const [result] = seen.assistant[1]!.messages.at(-1)!.content as { content: string; is_error?: boolean }[];
    expect(result!.is_error).toBeUndefined();
    expect(result!.content).toMatch(/used up its steps before it finished/);
    expect(helperEvidence(result!.content)).toEqual(['E1']);
    const [trace] = await world.db.query<{ outcome: string; steps: number }>('SELECT outcome, steps FROM conversation_delegations WHERE conversation_id = $1', [conv.id]);
    expect(trace).toEqual({ outcome: 'max_steps', steps: 2 });
  });
});
