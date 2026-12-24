import type { ModelErrorKind } from '../types.js';

/**
 * More than the model can read at once. No provider gives this case a status of its own, only words: Claude says
 * "prompt is too long"; OpenAI-compatible APIs speak of the context length, or name it in the error's code.
 */
const CONTEXT_FULL = /prompt is too long|maximum context length|context[_ ]length[_ ]exceeded|context window/i;

/** What an HTTP answer means, which every provider's API agrees on; `said` is the error in its words. */
export function kindOfStatus(status: number, said: string): ModelErrorKind {
  if (status === 401 || status === 403) return 'key_rejected';
  if (status === 404) return 'no_such_model';
  if (status === 413) return 'too_large';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  if (status === 400) return CONTEXT_FULL.test(said) ? 'context_full' : 'refused';
  return 'other';
}
