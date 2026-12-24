import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { authenticate, type Principal } from '../src/auth.js';
import { buildRequest, featureKey, runTurn, type ChatEvent } from '../src/ai/agent.js';
import { claudeModel, type ClaudeCall } from '../src/ai/providers/anthropic.js';
import { toClaudeRequest } from '../src/ai/providers/claude-request.js';
import { refusedOptions, withOptionalFeatures } from '../src/ai/providers/optional.js';
import { Conversations } from '../src/ai/conversations.js';
import { buildWorld, type World } from './helpers.js';
import { claudeMessage, sdkError } from './support/model.js';

/**
 * Much of what the assistant asks of Claude's API is optional: betas that may
 * be withdrawn, and settings some models do not take. If the API refuses one,
 * the assistant must keep working without it. (A file of its own: what the
 * process learns here lasts for the rest of the process.)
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

const refusal = (message: string) => sdkError(400, 'invalid_request_error', message);

describe('when the API refuses an optional feature', () => {
  const full = toClaudeRequest(buildRequest('claude-newer-9', [], [{ role: 'user', content: 'Hi' }]));

  it('recognises which one from what the API says, and nothing in any other error', () => {
    const named = (message: string) => refusedOptions(refusal(message), full);
    expect(named("context_management.edits.1: Input tag 'compact_20260112' found using 'type' does not match")).toEqual(['trimming long conversations']);
    expect(named('Unexpected value(s) `compact-2026-01-12` for the `anthropic-beta` header.')).toEqual(['trimming long conversations']);
    expect(named('Unexpected value(s) `server-side-fallback-2026-07-01` for the `anthropic-beta` header.')).toEqual(['a fallback model for declined requests']);
    expect(named('Unexpected value(s) `thinking-display-updates-2026-08-18`, `thinking-binding-controls-2026-08-01` for the `anthropic-beta` header.')).toEqual([
      'progress notes',
      'setting aside reasoning that no longer matches',
    ]);
    expect(named('This model does not support the effort parameter.')).toEqual(['the effort level']);
    expect(named('adaptive thinking is not supported on this model')).toEqual(['adaptive thinking']);
    expect(named('prompt is too long: 1048577 tokens > 1000000 maximum')).toEqual([]);
    expect(named('messages.3.content: edits are not allowed in a compact form')).toEqual([]);
    expect(refusedOptions(new Error('context_management'), full)).toEqual([]);
    // Nothing is left out twice: what the request no longer asks for cannot be what was refused.
    const { context_management: _gone, ...rest } = full;
    expect(refusedOptions(refusal('context_management: Extra inputs are not permitted'), rest)).toEqual([]);
  });

  it('asks again without each one refused, down to a bare request, and remembers it for that model only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const seen: BetaMessageStreamParams[] = [];
    // A model that takes none of it, one refusal at a time, as the API answers.
    const bare: ClaudeCall = async (params) => {
      seen.push(params);
      if (params.betas?.length) throw refusal(`Unexpected value(s) \`${params.betas[0]}\` for the \`anthropic-beta\` header.`);
      if (params.output_config) throw refusal('This model does not support the effort parameter.');
      if (params.thinking) throw refusal('adaptive thinking is not supported on this model');
      return claudeMessage([{ type: 'text', text: 'Hello.' }], 'end_turn', { model: params.model, usage: { input_tokens: 10, output_tokens: 3 }, context_management: null });
    };
    const quiet = { onBlock: () => undefined, onText: () => undefined, onThinking: () => undefined };
    await withOptionalFeatures(bare, 'row-9')(full, quiet, new AbortController().signal);
    const last = seen.at(-1)!;
    expect(last).toMatchObject({ model: 'claude-newer-9', max_tokens: full.max_tokens, system: full.system, messages: full.messages });
    expect([last.betas, last.output_config, last.thinking, last.context_management, last.fallbacks]).toEqual([[], undefined, undefined, undefined, undefined]);
    // The request given is left as it was: its caller may send it to another model.
    expect(full.betas).toHaveLength(5);

    seen.length = 0;
    await withOptionalFeatures(bare, 'row-9')(full, quiet, new AbortController().signal);
    expect(seen).toHaveLength(1);
    await withOptionalFeatures(bare, 'row-10')(full, quiet, new AbortController().signal);
    expect(seen.length).toBeGreaterThan(2);
    // Any other error is the caller's.
    const broken: ClaudeCall = async () => {
      throw refusal('messages: roles must alternate');
    };
    await expect(withOptionalFeatures(broken, 'row-9')(full, quiet, new AbortController().signal)).rejects.toThrow('roles must alternate');
    warn.mockRestore();
  });

  it('remembers a refusal for one organization’s model only', () => {
    expect(featureKey('org-a', 'claude-opus-5-5', 'row-1')).toBe('row-1');
    expect(featureKey('org-a', 'claude-opus-5-5', undefined)).not.toBe(featureKey('org-b', 'claude-opus-5-5', undefined));
    expect(featureKey('org-a', 'claude-opus-5-5', undefined)).not.toBe(featureKey('org-a', 'claude-sonnet-5-5', undefined));
  });

  it('keeps answering in a conversation when long ones can no longer be trimmed, and stops asking for it', async () => {
    const seen: BetaMessageStreamParams[] = [];
    const api: ClaudeCall = async (params) => {
      seen.push(JSON.parse(JSON.stringify(params)) as BetaMessageStreamParams);
      if (params.context_management) throw refusal("context_management: Extra inputs are not permitted");
      return claudeMessage([{ type: 'text', text: 'Hello.' }], 'end_turn', { model: params.model, usage: { input_tokens: 10, output_tokens: 3 }, context_management: null });
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const conversations = new Conversations(world.db, ana);
    const say = async (text: string, name = 'claude-opus-5-5') => {
      const conv = await conversations.create({ model: name, dashboardId: null });
      const events: ChatEvent[] = [];
      await runTurn({ services: world.services, who: ana, conversations, model: claudeModel(api, name), retryDelay: () => 0 }, { conversation: conv, text }, (e) => events.push(e), new AbortController().signal);
      return events;
    };

    const first = await say('Hi');
    expect(first.some((e) => e.type === 'error')).toBe(false);
    expect(first.some((e) => e.type === 'text' && e.delta === 'Hello.') || first.some((e) => e.type === 'done')).toBe(true);
    expect(seen.map((p) => Boolean(p.context_management))).toEqual([true, false]);
    expect(seen[1]!.betas ?? []).not.toContain('context-management-2025-06-27');
    expect(warn).toHaveBeenCalledTimes(1);

    // Later answers of this model go without them from the start.
    await say('Hi again');
    expect(seen.map((p) => Boolean(p.context_management))).toEqual([true, false, false]);
    // Another model was not refused: it is still sent them (and refused once, as the first was).
    await say('Hi there', 'claude-sonnet-5-5');
    expect(seen.map((p) => Boolean(p.context_management))).toEqual([true, false, false, true, false]);
    warn.mockRestore();
  });
});
