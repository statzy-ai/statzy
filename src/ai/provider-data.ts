import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';

/**
 * A block a stored answer keeps for one provider's model only: what another provider's API sends that Claude's
 * message format has no place for. Today, an OpenAI-compatible model's reasoning, which some servers need sent back
 * with the tool calls it led to. Its adapter sends it back only to the same model; Claude's adapter always leaves
 * it out (the API refuses a block it does not know), and the transcript shows it as the model's progress.
 */
export interface ProviderDataBlock {
  type: 'provider_data';
  provider: 'openai';
  /** The model that wrote it, as the organization named it: only that model is sent it again. */
  model: string;
  /** The reasoning, under the field the server named it with. */
  data: { field: ReasoningField; text: string };
}

/** The names OpenAI-compatible servers give a model's reasoning: reasoning_content (DeepSeek, vLLM, Kimi), reasoning (OpenRouter, Ollama). */
export type ReasoningField = 'reasoning_content' | 'reasoning';

/** The block as a provider's data, or null for any other block. */
export function providerDataOf(block: unknown): ProviderDataBlock | null {
  if (typeof block !== 'object' || block === null) return null;
  const b = block as Partial<ProviderDataBlock>;
  return b.type === 'provider_data' && typeof b.model === 'string' && typeof b.data?.text === 'string' ? (b as ProviderDataBlock) : null;
}

/** The messages without other providers' blocks, for Claude's API. The same array when there were none. */
export function withoutProviderData(messages: BetaMessageParam[]): BetaMessageParam[] {
  const has = (m: BetaMessageParam) => m.role === 'assistant' && Array.isArray(m.content) && m.content.some((b) => providerDataOf(b) !== null);
  if (!messages.some(has)) return messages;
  return messages.map((m) => (has(m) ? ({ ...m, content: (m.content as unknown[]).filter((b) => providerDataOf(b) === null) } as BetaMessageParam) : m));
}
