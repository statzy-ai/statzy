import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';

/** What leaves for a channel: caught here instead of the network. */
const posted: { url: string; body: string }[] = [];
let answerStatus = 200;
vi.mock('../src/outbound.js', async (original) => ({
  ...(await original<typeof import('../src/outbound.js')>()),
  outboundFetch: vi.fn(async (url: string, init: RequestInit) => {
    posted.push({ url: String(url), body: String(init.body) });
    return new Response('', { status: answerStatus });
  }),
}));

const { createToken, createUser, setMember } = await import('../src/admin.js');
const { authenticate } = await import('../src/auth.js');
const { saveAiSettings } = await import('../src/ai/registry.js');
const { createChannel } = await import('../src/channels.js');
const { Investigations, runDueInvestigations } = await import('../src/investigations/service.js');
const { buildWorld } = await import('./helpers.js');
import type { ModelCall } from '../src/ai/agent.js';
import type { AnalysisAnswer } from '../src/ai/analysis.js';
import type { Principal } from '../src/auth.js';
import type { Mailer, MailMessage } from '../src/mail.js';

/**
 * A scheduled question's answer posted to the team's channels: picked by editors and leads (never viewers), with
 * people by email or none, in the question's language; its conclusion and first findings, never what it could not
 * check. Team demo/spain: Ana (lead), Luis (viewer).
 */

let world: Awaited<ReturnType<typeof buildWorld>>;
const who: Record<string, Principal> = {};
const outbox: MailMessage[] = [];
const mailer: Mailer = { send: async (m) => void outbox.push(m) };
const of = (name: string) => new Investigations(world.services, who[name]!, mailer);
let slack = '';

const replies: unknown[][] = [];
const model = (): ModelCall => async (params, on) => {
  const content = replies.shift();
  if (!content) throw new Error('No scripted reply left');
  for (const b of content as { type: string; id?: string; name?: string }[]) if (b.type === 'tool_use') on.onBlock('tool', { id: b.id!, name: b.name! });
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: params.model,
    content,
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  } as unknown as BetaMessage;
};
const ai = { model };
const answers = (a: Partial<AnalysisAnswer> = {}) =>
  replies.push([
    {
      type: 'tool_use',
      id: `toolu_${Date.now()}_${replies.length}`,
      name: 'submit_analysis',
      input: {
        conclusion: 'Returns rose to 6.1 %, from 4.3 % the week before.',
        findings: [1, 2, 3, 4, 5].map((n) => ({ text: `Finding ${n}.`, confidence: 'likely', evidence: [] })),
        ruled_out: [],
        unverified: ['Why customers returned them.'],
        next_step: 'Look at the North store.',
        visuals: [],
        ...a,
      },
    },
  ]);
const runNext = async (id: string) => {
  const [row] = await world.db.query<{ next_run_at: Date }>('SELECT next_run_at FROM analysis_schedules WHERE id = $1', [id]);
  return runDueInvestigations(world.services, mailer, ai, new Date(new Date(row!.next_run_at).getTime() + 60_000));
};
const weekly = { question: 'How did returns go last week, and why?', frequency: 'weekly', weekday: 1, hour: 8, language: 'es' };

beforeAll(async () => {
  world = await buildWorld();
  for (const [key, email] of [
    ['ana', 'ana@demo.com'],
    ['luis', 'luis@demo.com'],
  ] as const) {
    who[key] = (await authenticate(world.db, (await createToken(world.db, { team: 'demo/spain', email })).token))!;
  }
  await saveAiSettings(world.db, world.services.pool.box, { organizationId: who['ana']!.organizationId, userId: who['ana']!.userId, apiKey: 'sk-ant-test-0123456789abcdef' });
  await world.db.query('UPDATE organizations SET channels_allowed = true');
  slack = (await createChannel(world.services, who['ana']!.teamId, who['ana']!.userId, { name: 'Sales', kind: 'slack', url: 'https://hooks.slack.com/services/T/B/X' })).id;
  await createUser(world.db, { email: 'marta@demo.com', name: 'Marta' });
  await setMember(world.db, { team: 'demo/spain', email: 'marta@demo.com', role: 'editor' });
});
afterAll(async () => {
  await world?.db.close();
});

describe('a scheduled question posted to channels', () => {
  it('is picked by editors and leads, not viewers; with a channel, it may go to nobody by email', async () => {
    expect((await of('ana').list()).channels).toEqual([{ id: slack, name: 'Sales', kind: 'slack' }]);
    expect((await of('luis').list()).channels).toEqual([]);
    await expect(of('luis').create({ ...weekly, recipients: ['luis@demo.com'], channels: [slack] })).rejects.toMatchObject({ code: 'investigation.channels_viewer' });
    await expect(of('ana').create({ ...weekly, recipients: [], channels: ['00000000-0000-0000-0000-000000000000'] })).rejects.toMatchObject({ code: 'channel.not_found' });
    await expect(of('ana').create({ ...weekly, recipients: [] })).rejects.toMatchObject({ code: 'investigation.bad_recipients' });
    const made = await of('ana').create({ ...weekly, recipients: [], channels: [slack] });
    expect([made.recipients, made.channels]).toEqual([[], [{ id: slack, name: 'Sales', kind: 'slack' }]]);
    // Taking its channels away leaves it with nobody: refused.
    await expect(of('ana').update(made.id, { channels: [] })).rejects.toMatchObject({ code: 'investigation.no_one' });
    expect((await of('ana').update(made.id, { channels: [], recipients: ['ana@demo.com'] })).channels).toEqual([]);
    await of('ana').update(made.id, { channels: [slack], recipients: [] });
  });

  it('posts the conclusion and the first findings, never what it could not check, in the question’s language', async () => {
    const [item] = (await of('ana').list()).items;
    answers();
    posted.length = 0;
    outbox.length = 0;
    expect(await runNext(item!.id)).toEqual({ sent: 1, quiet: 0, failed: 0 });
    expect(outbox).toEqual([]);
    expect(posted.map((p) => p.url)).toEqual(['https://hooks.slack.com/services/T/B/X']);
    const message = JSON.parse(posted[0]!.body) as { text: string; blocks: unknown[] };
    expect(message.text).toBe('Investigación: How did returns go last week, and why?');
    const blocks = JSON.stringify(message.blocks);
    expect(blocks).toContain('Returns rose to 6.1 %');
    expect(blocks).toContain('• Finding 4. (probable)');
    expect(blocks).not.toContain('Finding 5.');
    expect(blocks).not.toContain('Why customers returned them.');
    // Not shared with the team: the button opens the assistant, not the person's conversation.
    expect(blocks).toContain('Abrir el asistente de análisis');
    expect(blocks).not.toContain('?chat=');
    expect(blocks).toContain('porque Ana programó esta pregunta en Spain');
  });

  it('links to the whole answer when it is shared with the team', async () => {
    const [item] = (await of('ana').list()).items;
    await of('ana').update(item!.id, { share: true });
    answers();
    posted.length = 0;
    await runNext(item!.id);
    expect(JSON.stringify(JSON.parse(posted[0]!.body).blocks)).toMatch(/\/analysis\?chat=[\w-]+/);
  });

  it('fails when its only channel refuses it, and once the organization turns channels off', async () => {
    const [item] = (await of('ana').list()).items;
    answers();
    answerStatus = 404;
    try {
      expect(await runNext(item!.id)).toEqual({ sent: 0, quiet: 0, failed: 1 });
    } finally {
      answerStatus = 200;
    }
    const [row] = await world.db.query<{ last_error: string }>('SELECT last_error FROM analysis_schedules WHERE id = $1', [item!.id]);
    expect(row!.last_error).toBe('channel_failed');
    await world.db.query('UPDATE organizations SET channels_allowed = false');
    try {
      posted.length = 0;
      expect(await runNext(item!.id)).toEqual({ sent: 0, quiet: 0, failed: 1 });
      expect(posted).toEqual([]);
      const [off] = await world.db.query<{ last_error: string }>('SELECT last_error FROM analysis_schedules WHERE id = $1', [item!.id]);
      expect(off!.last_error).toBe('channels_off');
    } finally {
      await world.db.query('UPDATE organizations SET channels_allowed = true');
    }
  });
});
