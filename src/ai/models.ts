import type { HelperModel, ModelCall } from './agent.js';
import type { ResolvedModel } from './registry.js';
import { providerFor } from './providers/index.js';
import type { AiCredentials } from './settings.js';

/**
 * The model client for an organization's credentials: Claude through
 * Anthropic's API, or a model behind an OpenAI-compatible API. Tests (and the
 * end-to-end suite) pass their own instead. See providers/ for what each can do.
 */
export function modelFor(creds: AiCredentials, override?: ((apiKey: string) => ModelCall) | undefined): ModelCall {
  return providerFor(creds, override).call;
}

/** A helper's model client (delegate.ts), from the explore task's credentials; none without them. */
export function helperFor(creds: ResolvedModel | null, override?: ((apiKey: string) => ModelCall) | undefined): HelperModel | undefined {
  if (!creds) return undefined;
  return { model: modelFor(creds, override), modelName: creds.model, modelId: creds.modelId, provider: creds.provider, ...(creds.price ? { price: creds.price } : {}) };
}
