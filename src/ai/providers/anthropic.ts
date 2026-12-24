import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, BetaMessageStreamParams, BetaUsage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { DEFAULT_MODEL, knownModel, type ClaudeModelInfo } from '../settings.js';
import { ModelError, type ModelCall, type StreamHandlers } from '../types.js';
import { fromClaudeMessage, toClaudeRequest } from './claude-request.js';
import { kindOfStatus } from './errors.js';
import { withOptionalFeatures } from './optional.js';

/**
 * Claude through Anthropic's API: the official SDK, streamed, with the
 * organization's key. What a call asks for is written in claude-request.ts, and
 * what the API may refuse of it in optional.ts: these files are the only ones
 * that know the SDK.
 */

/** One call of the API as it takes it and answers it: what the parts of this adapter hand each other. */
export type ClaudeCall = (params: BetaMessageStreamParams, on: StreamHandlers, signal: AbortSignal) => Promise<BetaMessage>;

/** Output tokens that many streamed characters stand for, roughly: about three characters a token. */
export const streamedTokens = (chars: number) => Math.ceil(chars / 3);

/**
 * The usage of a call that did not finish: what the API reported (its input
 * and cache counts are final from the start), with the output counted as the
 * larger of the reported count and an estimate from the characters streamed.
 * Hidden reasoning streams no text, so the estimate is a lower bound.
 */
export function unfinishedUsage(reported: BetaUsage, streamedChars: number): BetaUsage {
  return { ...reported, output_tokens: Math.max(reported.output_tokens ?? 0, streamedTokens(streamedChars)) };
}

/**
 * An error of the SDK in the platform's terms; any other is left as it is, for it is not the API's. Only what the SDK
 * could not try again itself is worth asking again: it retries an error that comes before the answer starts, and not
 * a connection that broke, an answer the API ended with an overloaded or internal error once it had begun (an error
 * with no status), or one it could not read (a tool's input that is not valid JSON, a stream cut short).
 */
export function modelErrorOf(err: unknown): unknown {
  if (!(err instanceof Anthropic.AnthropicError)) return err;
  if (!(err instanceof Anthropic.APIError)) return new ModelError('unreadable', err.message, { again: true, cause: err });
  if (err instanceof Anthropic.APIUserAbortError) return new ModelError('stopped', err.message, { cause: err });
  if (err instanceof Anthropic.APIConnectionError) return new ModelError('unreachable', err.message, { again: true, cause: err });
  if (err.status === undefined) {
    const passes = err.type === 'overloaded_error' || err.type === 'api_error';
    return new ModelError(passes ? 'unavailable' : 'other', err.message, { again: passes, cause: err });
  }
  return new ModelError(kindOfStatus(err.status, err.apiMessage ?? err.message), err.message, { status: err.status, cause: err });
}

/** A model behind this call of the API. What it refuses is remembered under `key`: the organization's model. */
export function claudeModel(api: ClaudeCall, key: string): ModelCall {
  const call = withOptionalFeatures(api, key);
  return async (request, on, signal) => {
    try {
      return fromClaudeMessage(await call(toClaudeRequest(request), on, signal));
    } catch (err) {
      throw modelErrorOf(err);
    }
  };
}

/** The real model: Claude through the official SDK, with the organization's key. A model that gives fewer output tokens is asked for no more than it gives. */
export function anthropicModel(apiKey: string, key: string, maxOutputTokens?: number): ModelCall {
  const call = streamingModel(new Anthropic({ apiKey, maxRetries: 2 }));
  return claudeModel(maxOutputTokens ? (params, on, signal) => call({ ...params, max_tokens: Math.min(params.max_tokens, maxOutputTokens) }, on, signal) : call, key);
}

/** Streams each model call through this client: the web app gets every block as it starts, and the loop the usage as it grows. */
export function streamingModel(client: Anthropic): ClaudeCall {
  return async (params, on, signal) => {
    const stream = client.beta.messages.stream(params, { signal });
    let usage: BetaUsage | null = null;
    /** Characters of text, progress notes and tool input received, for a call that does not finish. */
    let streamed = 0;
    stream.on('streamEvent', (event) => {
      switch (event.type) {
        case 'message_start':
          usage = { ...event.message.usage };
          on.onUsage?.(usage);
          return;
        case 'message_delta': {
          if (!usage) return;
          // Counts in message_delta are totals so far; missing ones keep their earlier value.
          const delta = Object.fromEntries(Object.entries(event.usage).filter(([, v]) => v !== null && v !== undefined));
          usage = { ...usage, ...delta } as BetaUsage;
          on.onUsage?.(usage);
          return;
        }
        case 'content_block_delta': {
          const d = event.delta;
          if (d.type === 'text_delta') streamed += d.text.length;
          else if (d.type === 'thinking_delta') streamed += d.thinking.length;
          else if (d.type === 'input_json_delta') streamed += d.partial_json.length;
          return;
        }
        case 'content_block_start': {
          const block = event.content_block;
          if (block.type === 'text') on.onBlock('text', {});
          else if (block.type === 'thinking') on.onBlock('progress', {});
          else if (block.type === 'tool_use' || block.type === 'server_tool_use') on.onBlock('tool', { id: block.id, name: block.name });
          else if (block.type === 'tool_search_tool_result') {
            on.onBlock('tool_done', { id: block.tool_use_id, ok: block.content.type !== 'tool_search_tool_result_error' });
          }
          return;
        }
      }
    });
    stream.on('text', (delta) => on.onText(delta));
    stream.on('thinking', (delta) => on.onThinking(delta));
    try {
      return await stream.finalMessage();
    } catch (err) {
      // Stopped or broken off: the output so far is estimated from what streamed, since its final count never came.
      if (usage) on.onUsage?.(unfinishedUsage(usage, streamed));
      throw err;
    }
  };
}

/**
 * Checks a key without spending: reading a model's description needs a valid
 * key. A model this version knows is asked for, so another one's name is not
 * what decides whether the key works.
 */
export async function checkApiKey(apiKey: string, model: string): Promise<{ ok: true } | ApiRefusal> {
  try {
    await catalog(apiKey).retrieve(knownModel(model) ?? DEFAULT_MODEL);
    return { ok: true };
  } catch (err) {
    return refusalOf(err);
  }
}

type ApiRefusal = { ok: false; reason: 'rejected' | 'unreachable' | 'other'; message: string };

/** The API's list of models, which costs nothing to read. */
const catalog = (apiKey: string) => new Anthropic({ apiKey, maxRetries: 1, timeout: 15_000 }).models;

function refusalOf(err: unknown): ApiRefusal {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return { ok: false, reason: 'rejected', message: 'The API rejected this key.' };
  }
  if (err instanceof Anthropic.APIConnectionError) return { ok: false, reason: 'unreachable', message: 'The API could not be reached from this server.' };
  return { ok: false, reason: 'other', message: err instanceof Error ? err.message : String(err) };
}

const described = (m: Anthropic.ModelInfo): ClaudeModelInfo => ({ id: m.id, label: m.display_name, maxOutputTokens: m.max_tokens ?? null });

/** What the API says of a Claude model this version does not know; null when it has no such model, or has retired it. */
export async function findClaudeModel(apiKey: string, model: string): Promise<{ ok: true; model: ClaudeModelInfo | null } | ApiRefusal> {
  try {
    const found = await catalog(apiKey).retrieve(model);
    return { ok: true, model: found.lifecycle === 'retired' ? null : { ...described(found), id: model } };
  } catch (err) {
    return err instanceof Anthropic.NotFoundError ? { ok: true, model: null } : refusalOf(err);
  }
}

/** The models the key may use now, newest first, as the API gives them. */
export async function listClaudeModels(apiKey: string): Promise<{ ok: true; models: ClaudeModelInfo[] } | ApiRefusal> {
  try {
    const models: ClaudeModelInfo[] = [];
    for await (const m of catalog(apiKey).list({ limit: 100 })) if (m.lifecycle !== 'retired') models.push(described(m));
    return { ok: true, models };
  } catch (err) {
    return refusalOf(err);
  }
}
