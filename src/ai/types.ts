import type { ProviderDataBlock } from './provider-data.js';

/**
 * What the assistant and a model say to each other, in the platform's own terms. The loop, its tools and everything
 * else that asks a model use these; each provider's adapter (providers/) turns a request into its API's and the
 * answer back, and is the only code that knows its SDK. A provider's new version is then a change to its adapter.
 *
 * The blocks of a message are also how conversations are stored (conversation_messages.content), so their fields
 * keep the names they were stored with, which are those of the first provider's API: changing one needs a migration.
 */

// ---------------------------------------------------------------- blocks

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ImageBlock {
  type: 'image';
  source: { type: 'base64'; media_type: string; data: string } | { type: 'url'; url: string };
}

export interface DocumentBlock {
  type: 'document';
  title?: string | null;
  source: { type: 'base64'; media_type: string; data: string } | { type: 'text'; media_type: 'text/plain'; data: string };
}

/** How a stored message refers to a file it carries; the file itself is stored once, apart, and read in before a call. */
export interface FileRef {
  type: 'platform_file';
  id: string;
}

/** A tool the model asks the platform to run. */
export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: unknown;
}

/** What a tool answered, under the id it was asked with. */
export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content?: string | (TextBlock | ImageBlock | DocumentBlock | FileRef)[];
  is_error?: boolean;
}

/** The model's reasoning. Its text is empty when the provider hides it; the rest is what the provider checks it by. */
export interface ThinkingBlock {
  type: 'thinking';
  thinking: string;
  signature: string;
}

/** A tool the provider runs itself (the search among deferred tools), and what it found: both come in the same answer. */
export interface ServerToolUseBlock {
  type: 'server_tool_use';
  id: string;
  name: string;
  input: unknown;
}

export interface ToolSearchResultBlock {
  type: 'tool_search_tool_result';
  tool_use_id: string;
  content: { type: 'tool_search_tool_search_result'; tool_references: { type: 'tool_reference'; tool_name: string }[] } | { type: 'tool_search_tool_result_error' };
}

/** The provider summarized what came before: the summary stands for it. */
export interface CompactionBlock {
  type: 'compaction';
  content: string | null;
}

/** The provider had another model answer from here on: the one asked had declined. */
export interface FallbackBlock {
  type: 'fallback';
}

/** Blocks only the provider that wrote them reads: kept as they came and sent back as they were. */
export interface OpaqueBlock {
  type: 'redacted_thinking' | 'mcp_tool_use' | 'mcp_tool_result';
  [field: string]: unknown;
}

export type Block =
  | TextBlock
  | ImageBlock
  | DocumentBlock
  | FileRef
  | ToolUseBlock
  | ToolResultBlock
  | ThinkingBlock
  | ServerToolUseBlock
  | ToolSearchResultBlock
  | CompactionBlock
  | FallbackBlock
  | OpaqueBlock
  | ProviderDataBlock;

// ---------------------------------------------------------------- what a model is asked

/** One message of a conversation. The platform's own come as 'system', in the middle of it too. */
export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string | Block[];
}

/** A tool's input, as a JSON Schema of an object. */
export type InputSchema = { type: 'object'; [keyword: string]: unknown };

/** A tool the platform runs. */
export interface Tool {
  name: string;
  description?: string;
  input_schema: InputSchema;
  /** Its input may arrive as it is written, instead of once it is whole. */
  eager_input_streaming?: boolean;
  /** Not loaded until the model finds it with the tool search (capabilities.toolSearch). */
  defer_loading?: boolean;
}

/** The search among deferred tools, which the provider runs. */
export interface ToolSearch {
  type: 'tool_search';
  name: string;
}

export type ModelTool = Tool | ToolSearch;

export interface ModelRequest {
  model: string;
  /** The most output tokens of the answer, with the model's reasoning. */
  max_tokens: number;
  system?: string;
  messages: Message[];
  tools?: ModelTool[];
  /** Whether it may, must or may not use tools; made to answer with one of them where a provider allows it (capabilities.forcedToolChoice). */
  tool_choice?: { type: 'auto' | 'any' | 'none' } | { type: 'tool'; name: string };
  /**
   * One call of a conversation that goes on: many calls over the same, growing messages. A provider that can reads
   * what it already read from a cache, trims what grew too long, and says what the model is doing meanwhile. Without
   * it the call is asked and answered alone.
   */
  conversation?: {
    /** The tools whose results are never trimmed: what they said is needed to the end. */
    keepResultsOf: string[];
  };
}

// ---------------------------------------------------------------- what it answers

export type StopReason = 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' | 'pause_turn' | 'compaction' | 'refusal' | 'model_context_window_exceeded';

/** The tokens of a call, as they are billed: input read from the cache and written to it are counted apart. */
export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  /** What was written to the cache, by how long it is kept: each has its price. */
  cache_creation?: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number } | null;
  /** The answers it took, when the provider tried more than once (a model that declined, then another one): each is billed at its model's price. */
  iterations?: { type: string; model?: string | null; input_tokens?: number; output_tokens?: number }[] | null;
}

/** Reasoning of an earlier answer that the provider did not take back as it was. */
export interface SetAside {
  /** Where it was in the request. */
  path: string;
  reason: string;
  /** Dropped, or let through although it failed the provider's check. */
  dropped: boolean;
}

export interface Answer {
  /** The model that answered, as the provider names it. */
  model: string;
  content: Block[];
  stop_reason: StopReason | null;
  usage: Usage;
  /** Tokens of old tool results left out of what the model read, to make room. */
  trimmed_tokens?: number;
  set_aside?: SetAside[];
}

/** What a call tells while it runs. */
export interface StreamHandlers {
  /** A block starts; a tool the API runs itself (tool search) starts as 'tool' and ends with 'tool_done' when its result comes. */
  onBlock(kind: 'text' | 'progress' | 'tool' | 'tool_done', block: { id?: string; name?: string; ok?: boolean }): void;
  onText(delta: string): void;
  onThinking(delta: string): void;
  /**
   * The usage so far: billed even when the call is stopped or breaks off. The
   * API reports the final output count only at the end, so for a call that
   * does not finish the last value is an estimate from what streamed.
   */
  onUsage?(usage: Usage): void;
}

/** One model call: the answer when it is whole, or a ModelError. */
export type ModelCall = (request: ModelRequest, on: StreamHandlers, signal: AbortSignal) => Promise<Answer>;

// ---------------------------------------------------------------- why it did not answer

/**
 * Why a call failed, whoever the provider is:
 * - key_rejected: the key is wrong, or may not do this;
 * - no_such_model: the provider has no model of that name, or no such address;
 * - rate_limited: too many requests for this key now;
 * - unavailable: the provider is overloaded or broken;
 * - unreachable: no answer, or a connection that broke off;
 * - unreadable: an answer that cannot be read (a tool's input that is not JSON);
 * - too_large: the request is larger than the provider takes;
 * - context_full: more than the model can read at once;
 * - refused: the provider does not take this request as it is written;
 * - stopped: the platform stopped it;
 * - other: any other answer.
 */
export type ModelErrorKind =
  | 'key_rejected'
  | 'no_such_model'
  | 'rate_limited'
  | 'unavailable'
  | 'unreachable'
  | 'unreadable'
  | 'too_large'
  | 'context_full'
  | 'refused'
  | 'stopped'
  | 'other';

export class ModelError extends Error {
  readonly kind: ModelErrorKind;
  /** The HTTP status the provider answered with, when it answered. */
  readonly status: number | undefined;
  /**
   * Worth asking again as it was: it failed in a way that passes, and the adapter has not already tried again (an
   * answer that broke off half way, which it cannot).
   */
  readonly again: boolean;

  constructor(kind: ModelErrorKind, message: string, o: { status?: number | undefined; again?: boolean; cause?: unknown } = {}) {
    super(message, o.cause === undefined ? undefined : { cause: o.cause });
    this.name = 'ModelError';
    this.kind = kind;
    this.status = o.status;
    this.again = o.again ?? false;
  }
}
