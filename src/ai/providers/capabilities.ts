import type { AiProvider } from '../settings.js';

/**
 * What the loop asks of a provider's models, instead of which provider it
 * talks to. Only what the loop decides lives here; the rest is decided where it
 * happens: the fallback model by the Claude model (AI_MODELS), and cache marks,
 * PDFs and reasoning by each adapter, which keeps or translates what its API
 * takes (openai-compatible.ts drops cache marks and turns a PDF into a note).
 */
export interface ModelCapabilities {
  /** The API trims long conversations itself (clearing old tool results, compaction). */
  contextEditing: boolean;
  /** Tools can be sent deferred, found through the API's own tool search. */
  toolSearch: boolean;
  /** The model may be made to answer with one tool (tool_choice "tool"). Current Claude models refuse it. */
  forcedToolChoice: boolean;
}

const CAPABILITIES: Record<AiProvider, ModelCapabilities> = {
  anthropic: { contextEditing: true, toolSearch: true, forcedToolChoice: false },
  openai: { contextEditing: false, toolSearch: false, forcedToolChoice: true },
};

/** What a provider's models can do; Claude's when none is named (the default provider). */
export function capabilitiesOf(provider: AiProvider | undefined): ModelCapabilities {
  return CAPABILITIES[provider ?? 'anthropic'];
}
