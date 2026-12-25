import { describe, expect, it } from 'vitest';
import { claudeModel, modelErrorOf, type ClaudeCall } from '../src/ai/providers/anthropic.js';
import { fromClaudeMessage, toClaudeRequest } from '../src/ai/providers/claude-request.js';
import { ModelError, type ModelRequest } from '../src/ai/types.js';
import { TOOL_SEARCH } from '../src/apps/search.js';
import { claudeMessage, sdkError } from './support/model.js';

/** The edge between the platform's own terms for a model call (src/ai/types.ts) and Claude's API. */

const quiet = { onBlock: () => undefined, onText: () => undefined, onThinking: () => undefined };
const ASK: ModelRequest = { model: 'claude-opus-5-5', max_tokens: 100, system: 'Translate.', messages: [{ role: 'user', content: 'Hi' }] };
const tool = (name: string) => ({ name, description: name, input_schema: { type: 'object' as const } });

describe('a call as Claude’s API takes it', () => {
  it('asked alone, is only what was asked: no cache, no reasoning settings, no betas', () => {
    expect(toClaudeRequest(ASK)).toEqual({ ...ASK });
    expect(toClaudeRequest({ ...ASK, tools: [tool('submit')], tool_choice: { type: 'tool', name: 'submit' } })).toEqual({ ...ASK, tools: [tool('submit')], tool_choice: { type: 'tool', name: 'submit' } });
  });

  it('in a conversation, keeps everything before its messages the same from one call to the next', () => {
    const one = toClaudeRequest({ ...ASK, tools: [tool('read_guide')], conversation: { keepResultsOf: ['read_guide', 'not_offered'] } });
    const two = toClaudeRequest({ ...ASK, tools: [tool('read_guide')], messages: [...ASK.messages, { role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] }], conversation: { keepResultsOf: ['read_guide', 'not_offered'] } });
    expect(JSON.stringify({ ...one, messages: null })).toBe(JSON.stringify({ ...two, messages: null }));
    expect(one.context_management?.edits?.[0]).toMatchObject({ exclude_tools: ['read_guide'] });
  });

  it('names the tool search as the API does, and leaves other providers’ blocks out', () => {
    const sent = toClaudeRequest({
      ...ASK,
      tools: [TOOL_SEARCH, { ...tool('app_crm__find'), defer_loading: true }],
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: [{ type: 'provider_data', provider: 'openai', model: 'm', data: { field: 'reasoning', text: 'Hm.' } }, { type: 'text', text: 'Hello.' }] },
      ],
    });
    expect(sent.tools).toEqual([{ type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' }, { ...tool('app_crm__find'), defer_loading: true }]);
    expect(sent.messages[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] });
  });
});

describe('Claude’s answer in the platform’s terms', () => {
  it('keeps its blocks as they came, whatever they are: they go back to the API', () => {
    const blocks = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'redacted_thinking', data: 'xyz' },
      { type: 'a_block_of_tomorrow', value: { deep: [1] } },
      { type: 'text', text: 'Hi', citations: null },
    ];
    expect(fromClaudeMessage(claudeMessage(blocks, 'end_turn')).content).toEqual(blocks);
  });

  it('says how much was left out of what it read, and which reasoning did not go back', () => {
    const plain = fromClaudeMessage(claudeMessage([], 'end_turn', { context_management: null }));
    expect(plain).not.toHaveProperty('trimmed_tokens');
    expect(plain).not.toHaveProperty('set_aside');
    const answer = fromClaudeMessage(
      claudeMessage([], 'end_turn', {
        context_management: { applied_edits: [{ type: 'clear_tool_uses_20250919', cleared_input_tokens: 40_000, cleared_tool_uses: 4 }, { type: 'compact_20260112' }] },
        input_transformations: [
          { type: 'thinking_dropped', path: 'messages.1.content.0', reason: 'model_binding_mismatch' },
          { type: 'thinking_mismatch_allowed', path: 'messages.3.content.0', reason: 'prefix_binding_mismatch' },
          { type: 'something_else', path: 'messages.5' },
        ],
      }),
    );
    expect(answer.trimmed_tokens).toBe(40_000);
    expect(answer.set_aside).toEqual([
      { path: 'messages.1.content.0', reason: 'model_binding_mismatch', dropped: true },
      { path: 'messages.3.content.0', reason: 'prefix_binding_mismatch', dropped: false },
    ]);
  });

  it('an answer the API ended before it was whole is not one: its half-written call never reaches the platform, and it is asked again', async () => {
    const half = [{ type: 'tool_use', id: 't1', name: 'save_dashboard', input: { name: 'sales' } }];
    for (const stop of ['schema_enforcement_failed', 'server_timeout'] as const) {
      const api: ClaudeCall = async () => claudeMessage(half, stop) as Awaited<ReturnType<ClaudeCall>>;
      const failed = await claudeModel(api, 'row')(ASK, quiet, new AbortController().signal).catch((e: unknown) => e);
      expect(failed, stop).toBeInstanceOf(ModelError);
      expect(failed).toMatchObject({ kind: 'unreadable', again: true });
      expect((failed as Error).message).toContain(stop);
    }
  });

  it('fails in the platform’s terms, with the API’s words and status', async () => {
    const kind = (status: number, said = 'no') => (modelErrorOf(sdkError(status, 'x', said)) as ModelError).kind;
    expect([401, 403, 404, 413, 429, 500, 529, 400, 422].map((s) => kind(s))).toEqual(['key_rejected', 'key_rejected', 'no_such_model', 'too_large', 'rate_limited', 'unavailable', 'unavailable', 'refused', 'other']);
    expect(kind(400, 'prompt is too long: 1048577 tokens > 1000000 maximum')).toBe('context_full');
    // What is not the API's stays what it is: a fault of the platform is not said to be the provider's.
    const bug = new TypeError('x is undefined');
    expect(modelErrorOf(bug)).toBe(bug);

    const api: ClaudeCall = async () => {
      throw sdkError(429, 'rate_limit_error', 'slow down');
    };
    const failed = await claudeModel(api, 'row')(ASK, quiet, new AbortController().signal).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(ModelError);
    expect(failed).toMatchObject({ kind: 'rate_limited', status: 429, again: false });
    expect((failed as Error).message).toContain('slow down');
    expect((failed as Error).cause).toBeInstanceOf(Error);
  });
});
