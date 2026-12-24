import type { AiProvider } from '../settings.js';

/**
 * What the loop asks of a provider's models, instead of which provider it
 * talks to. Only what the loop decides lives here; the rest is decided where it
 * happens: the fallback model by the Claude model (AI_MODELS); what Claude's API
 * may refuse, such as trimming long conversations, when it does (optional.ts); and
 * the cache, PDFs and reasoning by each adapter, which asks for what its API has and
 * translates the rest (openai-compatible.ts turns a PDF into a note).
 */
export interface ModelCapabilities {
  /** Tools can be sent deferred, found through the API's own tool search. */
  toolSearch: boolean;
  /** The model may be made to answer with one tool (tool_choice "tool"). Current Claude models refuse it. */
  forcedToolChoice: boolean;
}

const CAPABILITIES: Record<AiProvider, ModelCapabilities> = {
  anthropic: { toolSearch: true, forcedToolChoice: false },
  openai: { toolSearch: false, forcedToolChoice: true },
};

/** What a provider's models can do; Claude's when none is named (the default provider). */
export function capabilitiesOf(provider: AiProvider | undefined): ModelCapabilities {
  return CAPABILITIES[provider ?? 'anthropic'];
}
