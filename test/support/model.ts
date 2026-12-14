import type { BetaContentBlock, BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';

/**
 * A scripted model's answer, as the API would send it: the one place tests
 * build one, so a change in what the loop reads changes here only. `usage`
 * is laid over a call of 1,000 tokens in and 50 out; any other field
 * (`context_management`, `input_transformations`, …) is the answer's as given.
 */
export function message(
  content: unknown[],
  stop: BetaMessage['stop_reason'] | (string & {}),
  o: { id?: string; model?: string; usage?: Record<string, unknown>; [field: string]: unknown } = {},
): BetaMessage {
  const { id, model, usage, ...fields } = o;
  return {
    id: id ?? `msg_${Math.random().toString(36).slice(2, 10)}`,
    type: 'message',
    role: 'assistant',
    model: model ?? 'claude-opus-5-5',
    content: content as BetaContentBlock[],
    stop_reason: stop,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage },
    ...fields,
  } as unknown as BetaMessage;
}
