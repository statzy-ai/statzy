/**
 * The HTTP API's contract (see access.ts): the assistant's providers, the
 * team's channels and extracts, and imported files.
 */

export const AI_PROVIDERS = ['anthropic', 'openai'] as const;
/**
 * Where the assistant's model runs: Claude through Anthropic's API, or any
 * model behind an OpenAI-compatible API (OpenAI, Google Gemini, Mistral,
 * DeepSeek, OpenRouter, a local server such as Ollama), named by its address.
 */
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const CHANNEL_KINDS = ['slack', 'teams', 'webhook'] as const;
/** Where a channel posts: a Slack incoming webhook, a Microsoft Teams Workflows webhook, or a signed JSON post. */
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

/**
 * What happens in a team that a channel can hear of on its own, besides the deliveries and alerts that pick it.
 * Those about a dashboard (published, a comment, an alert) only when it is published for the whole team.
 */
export const CHANNEL_EVENTS = [
  'dashboard.published',
  'comment.created',
  'alert.firing',
  'alert.resolved',
  'schedule.paused',
  'schedule.failing',
  'dataset.late',
  'dataset.schema_changed',
  'dataset.checks_failed',
  'file.refresh_failed',
  'component.review',
] as const;
export type ChannelEvent = (typeof CHANNEL_EVENTS)[number];

/** A team's Google service account, for sheets shared with no one but it: its email, never its key. */
export interface GoogleAccountView {
  email: string;
  /** The name of the lead who added it. */
  set_by: string | null;
  set_at: string;
}

/** A team's channel outside the platform, and how it last went. */
export interface TeamChannel {
  id: string;
  name: string;
  kind: ChannelKind;
  /** Where it posts, its host only: the address itself is a secret. */
  host: string;
  created_by: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  /** What it hears of on its own (CHANNEL_EVENTS). */
  events: ChannelEvent[];
}

/** A service account's token that still works: never the token itself. */
export interface ServiceToken {
  prefix: string;
  name: string;
  /** For the assistant's tools (mcp) or the read API (api). */
  scope: 'mcp' | 'api';
  read_only: boolean;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
}

/** A member of a team that is not a person (a job, a spreadsheet, an agent): it works with its tokens, never signs in. */
export interface ServiceAccount {
  id: string;
  name: string;
  role: 'editor' | 'viewer';
  /** The ids (slugs) of its areas. */
  areas: string[];
  created_at: string;
  tokens: ServiceToken[];
}

/** append: each run's rows added with its time (a history); replace: the table is the last run (a copy). */
export type ExtractMode = 'append' | 'replace' | 'incremental';

/** A file the team imported as a table. */
export interface ImportedTable {
  name: string;
  file_name: string;
  rows: number;
  columns: { name: string; type: string }[];
  imported_by: string | null;
  imported_at: string;
  /** The address it is read from again on a schedule, when it was imported from one (GET /api/files only). */
  source?: FileSourceView | null;
}

/** What Files shows of a table's address: its host, never the address itself, which can hold a key. */
export interface FileSourceView {
  host: string;
  every_minutes: number;
  /** Not read again until someone resumes it (or the person who set it can no longer import files). */
  paused: boolean;
  next_refresh_at: string | null;
  last_refresh_at: string | null;
  status: 'ok' | 'failed' | null;
  /** Why the last refresh failed: in English, and its code and values for the reader's language. */
  error: string | null;
  error_code: string | null;
  error_params: Record<string, string | number> | null;
  set_by: string | null;
}

/** Values of a column the import could not read as its type: left empty. The code and its params make the sentence. */
export interface ImportWarning {
  column: string;
  count: number;
  example: string;
  message: string;
  code: string;
  params: Record<string, string | number>;
}

/** Where an organization sends its activity log, and how far the receiver got. */
export interface AuditSinkStatus {
  host: string;
  created_at: string;
  last_ok_at: string | null;
  last_error: string | null;
  /** Entries the receiver has not taken yet. */
  waiting: number;
}

export type AppSignIn = 'team' | 'person' | 'person_or_team';

/** A team application that uses each person's account, and whether this person connected theirs. */
export interface MyAppAccount {
  name: string;
  description: string;
  sign_in: Exclude<AppSignIn, 'team'>;
  connected_at: string | null;
}

/** What an import gives back: the table, and what the reading of the file had to say. */
export type ImportResult = ImportedTable & { connection: string; warnings?: ImportWarning[]; formulas_calculated?: number; formulas_without_result?: number };

export interface FilesState {
  available: boolean;
  connection: string | null;
  tables: ImportedTable[];
  can_import: boolean;
  limits: { bytes: number; rows: number; columns: number; tables: number };
}

/** A table imported from an https address, with how it is read again. */
export type ImportedFromAddress = ImportResult & { source: FileSourceView };

/** A table's address read again now: how it is read, and what the import gave (null: the file had not changed). */
export interface SourceRefreshed {
  source: FileSourceView | null;
  imported: ImportResult | null;
}

/** The sample data loaded: its tables, their datasets and the dashboard on them (created: none of it was there yet). */
export interface SampleLoaded {
  connection: string;
  tables: string[];
  datasets: string[];
  dashboard: string;
  created: boolean;
}
