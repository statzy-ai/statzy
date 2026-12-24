import type { HelperModel, ModelCall } from './agent.js';
import type { ResolvedModel } from './registry.js';
import { anthropicModel } from './providers/anthropic.js';
import { openAiCompatibleModel } from './providers/openai-compatible.js';
import { withOptionalFeatures } from './providers/optional.js';
import type { AiCredentials } from './settings.js';

/**
 * The model client for an organization's credentials: Claude through
 * Anthropic's API, or a model behind an OpenAI-compatible API. Tests (and the
 * end-to-end suite) pass their own instead. See providers/ for what each can do.
 */
export function modelFor(creds: AiCredentials & { modelId?: string }, override?: ((apiKey: string) => ModelCall) | undefined): ModelCall {
  if (creds.provider === 'openai') {
    return override?.(creds.apiKey) ?? openAiCompatibleModel({ baseUrl: creds.baseUrl ?? '', apiKey: creds.apiKey, server: creds.server, maxOutputTokens: creds.maxOutputTokens });
  }
  // What this model refuses is remembered for the organization's model, not for others that use the same one.
  return withOptionalFeatures(override?.(creds.apiKey) ?? anthropicModel(creds.apiKey, creds.maxOutputTokens), creds.modelId ?? creds.model);
}

/** A helper's model client (delegate.ts), from the explore task's credentials; none without them. */
export function helperFor(creds: ResolvedModel | null, override?: ((apiKey: string) => ModelCall) | undefined): HelperModel | undefined {
  if (!creds) return undefined;
  return { model: modelFor(creds, override), modelName: creds.model, modelId: creds.modelId, provider: creds.provider, ...(creds.price ? { price: creds.price } : {}) };
}
