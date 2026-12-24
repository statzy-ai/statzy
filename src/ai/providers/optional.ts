import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { errorText, log } from '../../log.js';
import type { ModelCall } from '../agent.js';

/**
 * What the platform asks of Claude's API and can do without. Betas come and go on the API's schedule, and models
 * differ in what they take; an organization may also name a model this version has never heard of. So nothing here is
 * a condition for an answer: when the API refuses one of these by its name, the same call is made again without it,
 * and that model is asked without it from then on (until the server starts again).
 */

/** The beta headers of the options below. */
export const BETAS = {
  /** Short progress notes between tool calls, while the reasoning stays hidden. */
  updates: 'thinking-display-updates-2026-08-18',
  /** If earlier messages ever stop matching (for example after an upgrade changes a tool), old reasoning is dropped instead of failing. */
  binding: 'thinking-binding-controls-2026-08-01',
  /** A declined request is retried by the API on the recommended fallback model. */
  fallback: 'server-side-fallback-2026-07-01',
  /** Old tool results are cleared from what the model reads once a conversation is long (server side: the stored conversation stays as sent). */
  contextEditing: 'context-management-2025-06-27',
  /** What came before is summarized by the API before a conversation outgrows the model's context window. */
  compaction: 'compact-2026-01-12',
} as const;

type Params = BetaMessageStreamParams;

interface Option {
  name: string;
  /** How a refusal of it reads: it names the request's field, a value of it, or its beta header. */
  refusal: RegExp;
  asked: (p: Params) => boolean;
  without: (p: Params) => Params;
}

const withoutBetas = (p: Params, ...gone: string[]): Params => (p.betas ? { ...p, betas: p.betas.filter((b) => !gone.includes(b)) } : p);

/** The thinking options without some of their fields. */
function thinkingWithout(p: Params, ...fields: string[]): Params {
  if (!p.thinking) return p;
  return { ...p, thinking: Object.fromEntries(Object.entries(p.thinking).filter(([k]) => !fields.includes(k))) as unknown as NonNullable<Params['thinking']> };
}

const OPTIONS: Option[] = [
  {
    name: 'trimming long conversations',
    refusal: /context_management|clear_tool_uses_20250919|compact_20260112|context-management-2025-06-27|compact-2026-01-12/,
    asked: (p) => Boolean(p.context_management),
    without: (p) => {
      const { context_management: _gone, ...rest } = p;
      return withoutBetas(rest, BETAS.contextEditing, BETAS.compaction);
    },
  },
  {
    name: 'progress notes',
    refusal: /thinking-display-updates|thinking[\w.]*\.display/,
    asked: (p) => Boolean(p.thinking && 'display' in p.thinking),
    without: (p) => withoutBetas(thinkingWithout(p, 'display'), BETAS.updates),
  },
  {
    name: 'setting aside reasoning that no longer matches',
    refusal: /thinking-binding-controls|block_binding|prefix_mismatch_behavior/,
    asked: (p) => Boolean(p.thinking && 'block_binding' in p.thinking),
    without: (p) => withoutBetas(thinkingWithout(p, 'block_binding'), BETAS.binding),
  },
  {
    name: 'a fallback model for declined requests',
    refusal: /server-side-fallback|\bfallbacks?\b/,
    asked: (p) => p.fallbacks !== undefined && p.fallbacks !== null,
    without: (p) => {
      const { fallbacks: _gone, ...rest } = p;
      return withoutBetas(rest, BETAS.fallback);
    },
  },
  {
    name: 'the effort level',
    refusal: /output_config|\beffort\b/,
    asked: (p) => Boolean(p.output_config?.effort),
    without: (p) => {
      const { output_config: _gone, ...rest } = p;
      return rest;
    },
  },
  {
    name: 'adaptive thinking',
    refusal: /adaptive thinking|thinking\.type\b/i,
    asked: (p) => Boolean(p.thinking),
    without: (p) => {
      const { thinking: _gone, ...rest } = p;
      return withoutBetas(rest, BETAS.updates, BETAS.binding);
    },
  },
];

/** The options of this request an API error refuses by name; none for any other error. */
export function refusedOptions(err: unknown, params: Params): string[] {
  if (!(err instanceof Anthropic.BadRequestError)) return [];
  return OPTIONS.filter((o) => o.asked(params) && o.refusal.test(err.message)).map((o) => o.name);
}

/** What each model was found not to take, by the organization's model (its row, or its name when it has none). */
const refused = new Map<string, Set<string>>();

/** Makes each call with every option the model is not known to refuse, and again without the ones it refuses now. */
export function withOptionalFeatures(call: ModelCall, key: string): ModelCall {
  return async (params, on, signal) => {
    const gone = refused.get(key) ?? new Set<string>();
    refused.set(key, gone);
    for (;;) {
      const sent = OPTIONS.filter((o) => gone.has(o.name)).reduce((p, o) => o.without(p), params);
      try {
        return await call(sent, on, signal);
      } catch (err) {
        // A refused request is answered before anything streams, so the call can simply be made again.
        const now = refusedOptions(err, sent);
        if (!now.length) throw err;
        for (const name of now) gone.add(name);
        log.warn('ai', 'The API refused an optional feature; this model is asked without it from now on', { model: params.model, without: now.join(', '), error: errorText(err) });
      }
    }
  };
}
