import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { modelErrorOf } from '../../src/ai/providers/anthropic.js';
import type { Answer, Block } from '../../src/ai/types.js';

type AnswerFields = { id?: string; model?: string; usage?: Record<string, unknown>; [field: string]: unknown };

/**
 * A scripted model's answer: the one place tests build one, so a change in
 * what the loop reads changes here only. `usage` is laid over a call of 1,000
 * tokens in and 50 out; any other field is the answer's as given.
 */
export function message(
  content: unknown[],
  stop: Answer['stop_reason'] | (string & {}),
  o: AnswerFields = {},
): Answer {
  const { id, model, usage, ...fields } = o;
  return {
    id: id ?? `msg_${Math.random().toString(36).slice(2, 10)}`,
    type: 'message',
    role: 'assistant',
    model: model ?? 'claude-opus-5-5',
    content: content as Block[],
    stop_reason: stop,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage },
    ...fields,
  } as unknown as Answer;
}

/** The same answer as Claude's API sends it, for the adapter to read (`context_management`, `input_transformations`, … as given). */
export const claudeMessage = (content: unknown[], stop: BetaMessage['stop_reason'], o: AnswerFields = {}): BetaMessage => message(content, stop, o) as unknown as BetaMessage;

/** The error Claude's SDK throws for this answer of the API; without a status, one that ended an answer already started. */
export function sdkError(status: number | undefined, type: string, said: string): Error {
  const body = { type: 'error', error: { type, message: said } };
  return status === undefined ? new Anthropic.APIError(undefined, body, undefined, new Headers(), type as never) : Anthropic.APIError.generate(status, body, said, new Headers());
}

/** That error as a model call fails with it. */
export const apiFailure = (status: number | undefined, type: string, said: string): Error => modelErrorOf(sdkError(status, type, said)) as Error;
