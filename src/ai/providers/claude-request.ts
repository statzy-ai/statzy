import type { BetaContentBlock, BetaInputTransformation, BetaMessage, BetaMessageParam, BetaMessageStreamParams, BetaToolUnion } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { CONTEXT_SUMMARY_AT, CONTEXT_TRIM_AT } from '../../shared/chat.js';
import { withoutProviderData } from '../provider-data.js';
import { AI_MODELS, type AiModel } from '../settings.js';
import { ModelError, type Answer, type Block, type ModelRequest, type ModelTool, type StopReason } from '../types.js';

/**
 * A call in the platform's terms (types.ts) as Claude's API takes it, and its answer back. The blocks of a message
 * are this API's already; what is written here is what a conversation asks of Claude and of no other provider: the
 * cache, its reasoning, trimming what grew too long and a second model for what the first one declines.
 */

/** The beta headers of what a conversation asks for. The API may refuse any of them: optional.ts. */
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

/**
 * Cached for an hour: people read an answer and think before writing again,
 * and a 5-minute cache would expire between turns and be written again in full.
 */
const CACHE = { type: 'ephemeral', ttl: '1h' } as const;

/**
 * Long conversations. Every turn sends the whole stored conversation, so the
 * API trims what the model reads instead: past CLEAR_TOOL_RESULTS_AT tokens it
 * clears old tool results (query rows, dashboard documents read earlier),
 * keeping the latest ones, in steps of at least CLEAR_AT_LEAST so the cached
 * conversation is written again rarely; past COMPACT_AT it summarizes what
 * came before, well inside the 1M-token window and leaving room for a whole
 * dashboard document. Neither edits the stored conversation: the API applies
 * them to its own copy, and preserved reasoning stays valid.
 */
export const CLEAR_TOOL_RESULTS_AT = CONTEXT_TRIM_AT;
const CLEAR_AT_LEAST = 50_000;
/** Tool calls whose results are kept when older ones are cleared. */
const KEEP_TOOL_USES = 6;
/** Past this many tokens, the API summarizes what came before. */
export const COMPACT_AT = CONTEXT_SUMMARY_AT;

const toolOf = (tool: ModelTool): BetaToolUnion => ('input_schema' in tool ? tool : { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' });

/** The request for one call. In a conversation, everything before `messages` is the same on every call. */
export function toClaudeRequest(request: ModelRequest): BetaMessageStreamParams {
  const { model, max_tokens, system } = request;
  const tools = request.tools?.map(toolOf);
  // Blocks kept for another provider's model (its reasoning) are never sent to Claude's API, which refuses them.
  const messages = withoutProviderData(request.messages) as BetaMessageParam[];
  if (!request.conversation) {
    return { model, max_tokens, ...(system === undefined ? {} : { system }), ...(tools ? { tools } : {}), ...(request.tool_choice ? { tool_choice: request.tool_choice } : {}), messages };
  }
  // A model this version does not know is asked for everything: what it does not take, the API refuses and the call
  // goes again without (optional.ts).
  const { fallbacks, updates } = Object.hasOwn(AI_MODELS, model) ? AI_MODELS[model as AiModel] : { fallbacks: true, updates: true };
  const names = new Set(request.tools?.map((t) => t.name));
  return {
    model,
    max_tokens,
    thinking: { type: 'adaptive', ...(updates ? { display: 'updates' as const } : {}), block_binding: { prefix_mismatch_behavior: 'drop_block' } },
    output_config: { effort: 'medium' },
    ...(system === undefined ? {} : { system: [{ type: 'text' as const, text: system, cache_control: CACHE }] }),
    ...(tools ? { tools } : {}),
    ...(request.tool_choice ? { tool_choice: request.tool_choice } : {}),
    messages,
    // The growing conversation is cached too, so each step only pays for what is new.
    cache_control: CACHE,
    // The same settings on every request, so they never change what is cached.
    context_management: {
      edits: [
        {
          type: 'clear_tool_uses_20250919',
          trigger: { type: 'input_tokens', value: CLEAR_TOOL_RESULTS_AT },
          keep: { type: 'tool_uses', value: KEEP_TOOL_USES },
          clear_at_least: { type: 'input_tokens', value: CLEAR_AT_LEAST },
          exclude_tools: request.conversation.keepResultsOf.filter((n) => names.has(n)),
        },
        { type: 'compact_20260112', trigger: { type: 'input_tokens', value: COMPACT_AT } },
      ],
    },
    betas: [...(updates ? [BETAS.updates] : []), BETAS.binding, BETAS.contextEditing, BETAS.compaction, ...(fallbacks ? [BETAS.fallback] : [])],
    ...(fallbacks ? { fallbacks: 'default' as const } : {}),
  };
}

const setAside = (t: BetaInputTransformation) => ({ path: t.path, reason: t.reason, dropped: t.type === 'thinking_dropped' });

/** The answer in the platform's terms. Its blocks are kept as they came: they go back to this API as they are. */
export function fromClaudeMessage(message: BetaMessage): Answer {
  // Stops of things the platform does not ask for (a tool's strict schema, a time limit). Such an answer is not whole
  // and a call in it may be half written: none of it is kept or run, and it is asked again.
  if (message.stop_reason === 'schema_enforcement_failed' || message.stop_reason === 'server_timeout') {
    throw new ModelError('unreadable', `The answer stopped before it was whole (${message.stop_reason}).`, { again: true });
  }
  const trimmed = (message.context_management?.applied_edits ?? []).reduce((n, e) => n + ('cleared_input_tokens' in e ? e.cleared_input_tokens : 0), 0);
  // Anything else the API says of what it was sent is not about reasoning.
  const aside = (message.input_transformations ?? []).filter((t) => t.type === 'thinking_dropped' || t.type === 'thinking_mismatch_allowed').map(setAside);
  return {
    model: message.model,
    content: message.content satisfies BetaContentBlock[] as unknown as Block[],
    stop_reason: message.stop_reason satisfies StopReason | null,
    usage: message.usage,
    ...(trimmed ? { trimmed_tokens: trimmed } : {}),
    ...(aside.length ? { set_aside: aside } : {}),
  };
}
