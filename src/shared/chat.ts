/**
 * Notices the assistant sends while it answers, by code: the server sends
 * them and the web app has a text of its own for each, in every language.
 */
export const NOTICE_CODES = [
  'refusal',
  'limit',
  'max_steps',
  'truncated',
  'stopped',
  'fallback',
  'budget',
  'turn_budget',
  'model_changed',
  'long_conversation',
  'compacted',
  'context_full',
] as const;

export type NoticeCode = (typeof NOTICE_CODES)[number];

/** Notices that end a turn before its answer is whole, and so say how it ended: the turn can be tried again or continued. */
export const TURN_ENDINGS: ReadonlySet<string> = new Set(['stopped', 'limit', 'refusal', 'max_steps', 'budget', 'turn_budget', 'truncated', 'context_full']);

export function isNoticeCode(code: string): code is NoticeCode {
  return (NOTICE_CODES as readonly string[]).includes(code);
}

/**
 * How full a conversation is, in tokens of its last request. Where the
 * provider's API trims long conversations itself (Anthropic's: see
 * providers/capabilities.ts), past the first mark it leaves older tool results
 * out of what the model reads, and past the second it summarizes the earlier
 * part; other providers are sent the whole conversation. The chat shows both
 * marks.
 */
export const CONTEXT_TRIM_AT = 150_000;
export const CONTEXT_SUMMARY_AT = 400_000;

/** What a person can name with @ in a message to the assistant: what the platform found for each goes with the message. */
export const MENTION_KINDS = ['dataset', 'dashboard', 'guide'] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];
/** Most things one message names. */
export const MAX_MENTIONS = 5;
