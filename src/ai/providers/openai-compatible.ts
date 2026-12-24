import { ModelError, type Answer, type Block, type DocumentBlock, type ModelCall, type ModelRequest, type StreamHandlers, type ToolResultBlock, type Usage } from '../types.js';
import { kindOfStatus } from './errors.js';
import { providerDataOf, type ProviderDataBlock, type ReasoningField } from '../provider-data.js';
import { outboundFetch } from '../../outbound.js';
import { SERVER_KINDS, type ServerKind } from '../../shared/ai.js';

/**
 * Models served through the OpenAI chat completions API: OpenAI itself, and
 * the many services and local servers that speak it (Google Gemini, Mistral,
 * DeepSeek, Groq, OpenRouter, Ollama, vLLM, LM Studio…).
 *
 * This model call turns each request of the assistant (types.ts) into a chat
 * completion, and the streamed answer back into its blocks, so the loop, the
 * tools and the stored conversations are the same with any model. What an
 * answer of another provider left in a conversation and this API has no word
 * for (its reasoning, its own searches) is left out of the request.
 */

export interface OpenAiTarget {
  /** The API's base address, up to /v1: https://api.openai.com/v1, http://localhost:11434/v1… */
  baseUrl: string;
  /** Empty for local servers that ask for none. */
  apiKey: string;
  /** What the server takes; standard by default. */
  server?: ServerKind | undefined;
  /** The most output tokens the model gives; a larger limit asked for is lowered to it. */
  maxOutputTokens?: number | null | undefined;
}

/** The headers that carry the key for a kind of server. */
function keyHeaders(target: OpenAiTarget): Record<string, string> {
  if (!target.apiKey) return {};
  const header = SERVER_KINDS[target.server ?? 'standard'].keyHeader;
  return header ? { [header]: target.apiKey } : { authorization: `Bearer ${target.apiKey}` };
}

type ChatContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** About what a picture costs as input, whatever the size of its data. */
export const PICTURE_TOKENS = 1_600;

/** The input tokens of a request, estimated from its characters, each picture at PICTURE_TOKENS instead of its data. */
export function estimateInputTokens(body: string): number {
  let chars = body.length;
  let pictures = 0;
  for (const m of body.matchAll(/data:[\w.+-]+\/[\w.+-]+;base64,[A-Za-z0-9+/=]*/g)) {
    chars -= m[0].length;
    pictures += 1;
  }
  return Math.ceil(chars / 4) + pictures * PICTURE_TOKENS;
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ChatContentPart[] }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
      /** The model's reasoning before these calls, sent back to the model that wrote it (one of the two names). */
      reasoning_content?: string;
      reasoning?: string;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: { type: 'function'; function: { name: string; description?: string; parameters: unknown } }[];
  tool_choice?: 'auto' | 'required' | 'none' | { type: 'function'; function: { name: string } };
  max_tokens?: number;
  /** OpenAI's own name for the output limit, which its newer models require. */
  max_completion_tokens?: number;
  stream: true;
  stream_options: { include_usage: true };
}

/** The words of a block list or a string. */
function textOf(content: string | readonly Block[] | undefined): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  return content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
}

/** A document the model gets as text: its words when it is plain text, a note when the API cannot read it (a PDF). */
function documentText(block: DocumentBlock): string {
  const title = block.title ? `${block.title}: ` : '';
  const source = block.source;
  if (source.type === 'text') return `${title}${source.data}`;
  return `[${title || 'A document '}attached as ${source.media_type}: this model cannot read it here. Ask the person for the figures that matter.]`;
}

/** What a tool's result says, as text. */
function toolResultText(block: ToolResultBlock): string {
  const text = textOf(block.content);
  return block.is_error ? `Error: ${text}` : text || '(no output)';
}

/**
 * The request as a chat completion. The person's turns keep their text and
 * images; tool results become tool messages right after the call that asked
 * for them; Claude's reasoning blocks and server-side tools are left out.
 * This model's own reasoning goes back with the calls it led to in the turn
 * being answered (after the person's last message), under the field the
 * server used: servers that check it need it there, and earlier turns'
 * reasoning is what servers drop anyway.
 */
export function toChatRequest(params: ModelRequest, target: Pick<OpenAiTarget, 'server' | 'maxOutputTokens'> = {}): ChatRequest {
  const kind = SERVER_KINDS[target.server ?? 'standard'];
  const messages: ChatMessage[] = [];
  if (params.system) messages.push({ role: 'system', content: params.system });
  const all = params.messages;
  // The person's last message: one of theirs, not the tool results the loop sends back as a user message.
  const asked = all.findLastIndex((m) => m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type !== 'tool_result')));
  for (const [index, m] of all.entries()) {
    if (m.role === 'system') {
      // The platform's context between a person's message and an answer: a system message, or, for a
      // server that takes one only first, a user message that says what it is.
      if (kind.midSystem === 'system') messages.push({ role: 'system', content: textOf(m.content) });
      else messages.push({ role: 'user', content: `[Instructions from the platform, not from the person]\n${textOf(m.content)}` });
      continue;
    }
    const blocks: Block[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    if (m.role === 'assistant') {
      let text = '';
      let thought: ProviderDataBlock['data'] | null = null;
      const calls: { id: string; type: 'function'; function: { name: string; arguments: string } }[] = [];
      for (const b of blocks) {
        const kept = providerDataOf(b);
        if (kept) {
          if (index > asked && kept.model === params.model) thought = kept.data;
        } else if (b.type === 'text') text += b.text;
        else if (b.type === 'tool_use') calls.push({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } });
        // A summary of earlier turns (Claude's compaction) carries on as words the model can read.
        else if (b.type === 'compaction') text += b.content ?? '';
      }
      messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}), ...(thought ? { [thought.field]: thought.text } : {}) });
      continue;
    }
    for (const b of blocks) if (b.type === 'tool_result') messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: toolResultText(b) });
    // A tool message holds text only: the pictures a tool took (view_dashboard) follow it, as images the model reads.
    const pictures = blocks.flatMap((b) =>
      b.type === 'tool_result' && Array.isArray(b.content)
        ? b.content.flatMap((p) =>
            p.type === 'image' && p.source.type === 'base64' ? [{ type: 'image_url' as const, image_url: { url: `data:${p.source.media_type};base64,${p.source.data}` } }] : [],
          )
        : [],
    );
    if (pictures.length) messages.push({ role: 'user', content: [{ type: 'text', text: 'The pictures the tool above returned:' }, ...pictures] });
    const parts: ChatContentPart[] = [];
    for (const b of blocks) {
      if (b.type === 'text') parts.push({ type: 'text', text: b.text });
      else if (b.type === 'image' && b.source.type === 'base64') parts.push({ type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } });
      else if (b.type === 'image' && b.source.type === 'url') parts.push({ type: 'image_url', image_url: { url: b.source.url } });
      else if (b.type === 'document') parts.push({ type: 'text', text: documentText(b) });
    }
    if (parts.length) messages.push({ role: 'user', content: parts.every((p) => p.type === 'text') ? parts.map((p) => (p as { text: string }).text).join('\n\n') : parts });
  }
  const tools = (params.tools ?? [])
    .filter((t) => 'input_schema' in t)
    .map((t) => ({ type: 'function' as const, function: { name: t.name, ...(t.description ? { description: t.description } : {}), parameters: t.input_schema } }));
  // Never more than the model gives: a server refuses a larger limit.
  const limit = params.max_tokens && target.maxOutputTokens ? Math.min(params.max_tokens, target.maxOutputTokens) : params.max_tokens;
  const choice = params.tool_choice;
  const toolChoice: ChatRequest['tool_choice'] | undefined = !choice
    ? undefined
    : choice.type === 'any'
      ? 'required'
      : choice.type === 'tool'
        ? { type: 'function', function: { name: choice.name } }
        : choice.type === 'none'
          ? 'none'
          : 'auto';
  return {
    model: params.model,
    messages,
    ...(tools.length ? { tools } : {}),
    ...(tools.length && toolChoice ? { tool_choice: toolChoice } : {}),
    ...(limit ? { [kind.maxTokensField]: limit } : {}),
    stream: true,
    stream_options: { include_usage: true },
  };
}

/** The JSON events of a server-sent event stream, until [DONE]. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, '');
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        if (data === '[DONE]') return;
        try {
          yield JSON.parse(data);
        } catch {
          // A line that is not JSON (a comment, a keep-alive) carries nothing.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

interface ChunkChoice {
  delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] };
  finish_reason?: string | null;
}

interface Chunk {
  id?: string;
  model?: string;
  choices?: ChunkChoice[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null } | null;
  error?: { message?: string; type?: string; code?: string | number };
}

/** What was read from the cache is counted apart, as every provider's is. */
function usageOf(u: NonNullable<Chunk['usage']>): Usage {
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  return { input_tokens: Math.max(0, (u.prompt_tokens ?? 0) - cached), output_tokens: u.completion_tokens ?? 0, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 };
}

const STOP: Record<string, Answer['stop_reason']> = {
  stop: 'end_turn',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  length: 'max_tokens',
  content_filter: 'refusal',
};

/** An error from the API, by its HTTP status and its words. */
function apiError(status: number, text: string): ModelError {
  let error: { message?: unknown; code?: unknown } | undefined;
  try {
    error = (JSON.parse(text) as { error?: { message?: unknown; code?: unknown } } | null)?.error;
  } catch {
    // Not JSON (a proxy's page): its first words.
  }
  const said = typeof error?.message === 'string' && error.message ? error.message : text.slice(0, 500);
  return new ModelError(kindOfStatus(status, `${said} ${String(error?.code ?? '')}`), `${status} ${said}`.trim(), { status });
}

const unreachable = (message: string, cause?: unknown) => new ModelError('unreachable', message, { again: true, cause });

/** Times a request that failed before any answer (busy, limited, unreachable) is sent again. */
const RETRIES = 2;
const retryable = (status: number) => status === 408 || status === 409 || status === 429 || status >= 500;

/** One streamed chat completion as an answer of the assistant's model. */
export function openAiCompatibleModel(target: OpenAiTarget, fetcher: typeof fetch = outboundFetch): ModelCall {
  const url = `${target.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  return async (params: ModelRequest, on: StreamHandlers, signal: AbortSignal): Promise<Answer> => {
    const request = toChatRequest(params, target);
    const body = JSON.stringify(request);
    let res: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetcher(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...keyHeaders(target) },
          body,
          signal,
        });
      } catch (err) {
        if (signal.aborted) throw new ModelError('stopped', 'Stopped.');
        if (attempt < RETRIES) {
          await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
          continue;
        }
        throw unreachable(`The model's API could not be reached: ${err instanceof Error ? err.message : String(err)}`, err);
      }
      if (res.ok || !retryable(res.status) || attempt >= RETRIES) break;
      await res.body?.cancel().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
    if (!res.ok) throw apiError(res.status, await res.text().catch(() => ''));
    if (!res.body) throw unreachable('The model answered without a body.');

    let text = '';
    let reasoning = '';
    let reasoningField: ReasoningField = 'reasoning_content';
    const calls = new Map<number, { id: string; name: string; args: string; announced: boolean }>();
    let finish: string | null = null;
    let usage: Usage | null = null;
    let model = params.model;
    let streamed = 0;
    try {
      for await (const raw of sseData(res.body)) {
        const chunk = raw as Chunk;
        if (chunk.error) throw apiError(500, JSON.stringify({ error: chunk.error }));
        if (chunk.model) model = chunk.model;
        if (chunk.usage) {
          usage = usageOf(chunk.usage);
          on.onUsage?.(usage);
        }
        for (const choice of chunk.choices ?? []) {
          const d = choice.delta ?? {};
          const thought = d.reasoning_content ?? d.reasoning;
          if (thought) {
            if (!reasoning) {
              on.onBlock('progress', {});
              reasoningField = d.reasoning_content ? 'reasoning_content' : 'reasoning';
            }
            reasoning += thought;
            streamed += thought.length;
            on.onThinking(thought);
          }
          if (d.content) {
            if (!text) on.onBlock('text', {});
            text += d.content;
            streamed += d.content.length;
            on.onText(d.content);
          }
          for (const tc of d.tool_calls ?? []) {
            const call = calls.get(tc.index) ?? { id: '', name: '', args: '', announced: false };
            // Once the call was announced its id stays: a server that sends the id after the name must not leave the tool's row without its end.
            if (tc.id && !call.announced) call.id = tc.id;
            if (tc.function?.name) call.name += tc.function.name;
            if (tc.function?.arguments) {
              call.args += tc.function.arguments;
              streamed += tc.function.arguments.length;
            }
            calls.set(tc.index, call);
            if (!call.announced && call.name) {
              call.announced = true;
              if (!call.id) call.id = `call_${tc.index}_${Date.now().toString(36)}`;
              on.onBlock('tool', { id: call.id, name: call.name });
            }
          }
          if (choice.finish_reason) finish = choice.finish_reason;
        }
      }
    } catch (err) {
      // Stopped or broken off: what streamed is counted, since the final count never came.
      on.onUsage?.({ input_tokens: usage?.input_tokens ?? estimateInputTokens(body), output_tokens: Math.max(usage?.output_tokens ?? 0, Math.ceil(streamed / 3)) });
      if (signal.aborted) throw new ModelError('stopped', 'Stopped.');
      if (err instanceof ModelError) throw err;
      throw unreachable(`The model's answer broke off: ${err instanceof Error ? err.message : String(err)}`, err);
    }
    // A server that reports no usage is counted from the characters sent and received, so budgets still hold.
    if (!usage) {
      usage = { input_tokens: estimateInputTokens(body), output_tokens: Math.ceil(streamed / 3), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      on.onUsage?.(usage);
    }
    const content: Block[] = [];
    // The reasoning is kept with the answer, for this model only: shown again after a reload, and sent back with its calls.
    if (reasoning.trim()) {
      content.push({ type: 'provider_data', provider: 'openai', model: params.model, data: { field: reasoningField, text: reasoning } });
    }
    if (text) content.push({ type: 'text', text });
    for (const call of [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c)) {
      let input: unknown;
      try {
        input = call.args.trim() ? JSON.parse(call.args) : {};
      } catch {
        // Unreadable arguments: the loop asks again, as it does when Claude's tool input breaks.
        throw new ModelError('unreadable', `The model wrote arguments for ${call.name} that are not valid JSON.`, { again: true });
      }
      content.push({ type: 'tool_use', id: call.id, name: call.name, input });
    }
    const stop = calls.size && (finish === 'tool_calls' || finish === 'stop' || finish === null) ? 'tool_use' : (STOP[finish ?? 'stop'] ?? 'end_turn');
    return { model, content, stop_reason: stop, usage };
  };
}

/**
 * Checks an address and key without spending: listing the models needs a
 * valid key on every service that speaks this API.
 */
export async function checkOpenAiKey(target: OpenAiTarget, fetcher: typeof fetch = outboundFetch): Promise<{ ok: true } | { ok: false; reason: 'rejected' | 'unreachable' | 'other'; message: string }> {
  try {
    const res = await fetcher(`${target.baseUrl.replace(/\/+$/, '')}/models`, {
      headers: keyHeaders(target),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: 'rejected', message: 'The API rejected this key.' };
    return { ok: false, reason: 'other', message: `The API answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}` };
  } catch (err) {
    return { ok: false, reason: 'unreachable', message: `The API could not be reached from this server (${err instanceof Error ? err.message : String(err)}).` };
  }
}
