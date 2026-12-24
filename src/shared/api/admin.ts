/**
 * The HTTP API's contract (see access.ts): the administration of the
 * installation, its organizations and teams (people, connections, datasets,
 * extracts, guides, applications, channels, the assistant, single sign-on,
 * plugins and the activity log), and imported files.
 */

import type { AiRole, ProbeCheck, ServerKind } from '../ai.js';
import type { CredentialPower } from '../credential-powers.js';
import type { DesignTokens } from '../design.js';
import type { GuideFileProblem, GuideReadMode } from '../skill.js';
import type { Retention, Role, ServiceProvider, SessionLimits, SsoProtocol, SsoRule } from './access.js';
import type { AiUsage } from './chat.js';
import type { OwnComponentSummary } from './dashboards.js';
import type { DesignChoices, DesignSystem } from './design.js';
import type { ComparedFigure, Verdict } from './evals.js';
import type { Frequency } from './schedules.js';
import type { PluginConnectionKind, PluginTexts } from './session.js';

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

export interface Invitation {
  id: string;
  email: string;
  role: Role | null;
  invitedBy: string | null;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

export interface TeamRegion {
  currency: string | null;
  time_zone: string | null;
  locale: string | null;
}

export interface TeamAdmin {
  id: string;
  name: string;
  organization: { id: string; name: string };
  can_manage_organization: boolean;
  mail: boolean;
  /** sso: the organization's single sign-on gave this membership and keeps it up to date; two_factor: signs in with a code after the password. */
  members: { email: string; name: string; role: Role; active: boolean; sso?: boolean; two_factor?: boolean; areas: string[] }[];
  invitations: Invitation[];
  areas: { id: string; name: string; members: string[]; dashboards: number }[];
  connections: {
    name: string;
    kind: string;
    url: string;
    username: string;
    databases: string[];
    /** What its database user may do besides reading, as its server said when it was last asked; none when it only reads, or is not known. */
    powers: CredentialPower[];
    timeout_s: number;
    max_rows: number;
    /** How many of its queries run at the same time. */
    max_concurrent: number;
    datasets: number;
    health: ConnectionHealth;
    /** Areas that query it otherwise than with the team's database user. */
    access: AreaConnectionAccess[];
    /** The database agent that reaches it, by name; null: the platform reaches it itself. */
    agent?: string | null;
  }[];
  /** The team's database agents: programs in other networks that reach databases for it. */
  agents?: DatabaseAgent[];
  plugins: {
    name: string;
    title: string;
    description: string;
    /** Its title and description in other languages (localized). */
    texts?: PluginTexts<'title' | 'description'>;
    version: string;
    builtin: boolean;
    enabled: boolean;
    components: string[];
    /** What else it adds, for everyone: themes for design systems, kinds of database, file formats. */
    themes?: string[];
    connectors?: string[];
    formats?: string[];
    /** Its connectors and formats are off: whoever runs the server did not allow its server code. */
    server_off?: boolean;
  }[];
  /** Kinds of database plugins add, for the connection form. */
  connection_kinds?: PluginConnectionKind[];
  ai: AiUsage;
  /** Where the team works; each null field takes the installation's (region_defaults). */
  region: TeamRegion;
  region_defaults: { currency: string; time_zone: string; locale: string };
  /** The organization's design systems, and the team's default. */
  design: DesignChoices;
  /** The team's own components (pt-x-…) and their review. */
  own_components: OwnComponentSummary[];
  guides: TeamGuideSummary[];
  datasets: TeamDataset[];
  /** Tools of the team's applications waiting for a lead: new or changed. */
  apps_waiting: number;
  /** Pages made outside the platform waiting for a lead to allow them. */
  pages_waiting: number;
}

/** What a lead decided about a tool of an application. */
export type AppToolClass = 'read' | 'sensitive' | 'action' | 'blocked';

/** What the assistant may do with it now. */
export type AppToolStatus = 'unclassified' | 'enabled' | 'changed' | 'blocked';

export interface AppTool {
  name: string;
  title: string | null;
  description: string;
  input_schema: Record<string, unknown>;
  class: AppToolClass | null;
  status: AppToolStatus;
  /** The version shown: a decision is sent with it, and is refused if the tool changed meanwhile. */
  hash: string;
  /** What the server's annotations suggest. */
  suggestion: AppToolClass | null;
  approved_by: string | null;
  approved_at: string | null;
  max_per_turn: number;
  max_per_day: number;
  calls_24h: number;
  failed_24h: number;
}

/** One of the team's other applications, through its MCP server. */
export interface TeamApp {
  name: string;
  description: string;
  url: string;
  header_name: string | null;
  has_secret: boolean;
  timeout_s: number;
  /** Who the application sees asking: the team's key, or each person's own account (with the team's key as fallback). */
  sign_in: AppSignIn;
  /** People who connected their own account in it. */
  accounts: number;
  checked_at: string | null;
  created_by: string | null;
  tools: AppTool[];
}

export interface AppCall {
  at: string;
  app: string;
  tool: string;
  by: string | null;
  outcome: 'ok' | 'error' | 'timeout' | 'unreachable' | 'refused';
  error: string | null;
  duration_ms: number;
  bytes: number;
  /** Null for a sensitive tool: its arguments are not kept. */
  args: unknown;
  /** What made it: the assistant reading, an action a person confirmed, or a dataset (a dashboard). */
  source: 'assistant' | 'action' | 'dataset';
}

export interface AppInput {
  name?: string;
  description?: string;
  url?: string;
  /** Null takes the header off. */
  header_name?: string | null;
  secret?: string;
  timeout_s?: number;
  sign_in?: AppSignIn;
}

/** What reading an application's tools again found. */
export interface AppToolChanges {
  added: string[];
  changed: string[];
  removed: string[];
}

/** How a connection has been doing, from the queries the platform ran on it. */
export interface ConnectionHealth {
  status: 'unused' | 'ok' | 'failing';
  last_ok_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  queries_24h: number;
  errors_24h: number;
  median_ms_24h: number | null;
}

/** One entry of the audit log. */
export interface AuditEntry {
  id: number;
  at: string;
  action: string;
  target: string;
  details: Record<string, unknown>;
  actor: { name: string; email: string } | null;
  team: { id: string; name: string } | null;
}

export interface AuditPage {
  entries: AuditEntry[];
  more: boolean;
}

/** What the activity log is narrowed to: kinds of action (comma-separated, a family ends with a dot), a person's email, days. */
export interface AuditFilters {
  action?: string;
  actor?: string;
  from?: string;
  to?: string;
}

/** A dataset as the team's leads review it. */
export interface TeamDataset {
  name: string;
  description: string;
  connection: string;
  parameters: number;
  columns: number;
  used_by: { name: string; title: string }[];
  updated_at: string;
  updated_by: string | null;
  certified: boolean;
  certified_at: string | null;
  certified_by: string | null;
  /** How long its results are kept for dashboards, in seconds: 0 not at all, null the default (five minutes; 30 seconds for one that reads an application). */
  cache_seconds: number | null;
  /** It reads a tool of one of the team's applications ({{app:…}}). */
  reads_apps: boolean;
  /** The datasets its query selects from ({{dataset:name}}), and those that select from it. */
  based_on: string[];
  base_of: string[];
}

/** Who scheduled work runs as, when a lead handed it over: a person or a service account. */
export interface RunsAs {
  id: string;
  name: string;
  service: boolean;
}

/** How a scheduled thing runs and how it last went. */
export interface ScheduledRun {
  id: string;
  frequency: Frequency;
  weekday: number | null;
  month_day: number | null;
  hour: number;
  by: string;
  /** Whether its author is still in the team (it can go back to them). */
  author_here: boolean;
  /** Whose access it runs with when a lead handed it over; null: its author. */
  runs_as: RunsAs | null;
  recipients: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  failures: number;
  paused: boolean;
}

/** What a team has scheduled: deliveries and alerts, questions for the analysis assistant, extracts. */
export interface TeamScheduled {
  deliveries: (ScheduledRun & { dashboard: string; title: string; kind: 'delivery' | 'alert'; personal: boolean; outside: number })[];
  investigations: (ScheduledRun & { question: string })[];
  extracts: {
    id: string;
    dataset: string;
    table_name: string;
    every_minutes: number;
    by: string | null;
    author_here: boolean;
    runs_as: RunsAs | null;
    next_run_at: string | null;
    last_run_at: string | null;
    last_status: string | null;
    last_error: string | null;
    /** The failure's code and values, worded in the reader's language. */
    last_error_code?: string | null;
    last_error_params?: Record<string, string | number> | null;
    paused: boolean;
  }[];
  /** The team's service accounts, to hand any of them over to. */
  service_accounts: { id: string; name: string; role: 'editor' | 'viewer' }[];
}

/** A dataset saved on a schedule into a table of imported files. */
export interface DatasetExtract {
  id: string;
  dataset: string;
  table: string;
  mode: ExtractMode;
  every_minutes: number;
  /** Days an appended extract keeps; null for a copy. */
  keep_days: number | null;
  /** Whose reading of the dataset it saves. */
  created_by: string | null;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: 'ok' | 'failed' | null;
  last_error: string | null;
  /** The failure's code and values, worded in the reader's language. */
  last_error_code?: string | null;
  last_error_params?: Record<string, string | number> | null;
  last_rows: number | null;
  /** How its latest runs on a schedule went, newest first. */
  recent?: { ok: boolean; at: string | null }[];
  paused: boolean;
  /** A run that waits for a place or goes on now (they run in the background); null when none does. */
  run_state?: 'queued' | 'running' | null;
  /** An incremental extract: the column and parameter of its watermark, where it stands, and whether it catches up a backlog. */
  incremental?: {
    column: string;
    param: string;
    type: 'date' | 'datetime' | 'int';
    keys: string[];
    overlap_minutes: number;
    start_from: string | null;
    watermark: string | null;
    behind: boolean;
  } | null;
}

/** How a dataset's runs went: the last day, and its latest runs. */
export interface DatasetRuns {
  day: { runs: number; failed: number; median_ms: number | null };
  runs: { at: string; by: string | null; source: string; duration_ms: number; rows: number | null; error: string | null }[];
}

export interface TeamDatasetDetail extends Omit<TeamDataset, 'parameters' | 'columns'> {
  sql: string;
  parameters: { name: string; type: string; description?: string }[];
  columns: { name: string; type: string }[];
}

/** A guide for the assistant, written by the team's leads. */
export interface TeamGuide {
  name: string;
  description: string;
  body: string;
  updated_at: string;
  updated_by: string | null;
}

/** A guide as the team's administration lists it. */
export interface TeamGuideSummary {
  name: string;
  description: string;
  /** Characters of the instructions (SKILL.md). */
  size: number;
  updated_at: string;
  updated_by: string | null;
  /** The files that come with the guide, and their characters. */
  files: number;
  files_size: number;
  /** Files that neither the instructions nor another file name (the reader's "Not mentioned"). */
  unmentioned: number;
}

/** One file of a guide, opened: what the server sends for it (its title, reading and mention are the list's). */
export type GuideFileBody = Pick<GuideFile, 'path' | 'size' | 'updated_at' | 'updated_by'> & { body: string };

/** A file that comes with a guide (a skill folder's references, examples, SQL). */
export interface GuideFile {
  path: string;
  size: number;
  /** Its first heading, or a comment on its first line. */
  title: string;
  updated_at: string;
  updated_by: string | null;
  /** How the assistant reads it when it opens it: whole, its outline then one section, or its start then some lines. */
  reads: GuideReadMode;
  /** Whether the guide's instructions or another of its files name it (its path, its name or its folder). */
  mentioned: boolean;
}

/** The lines of a guide that hold every word searched for. */
export interface GuideSearch {
  query: string;
  /** Lines found in all; matches holds the first ones. */
  total: number;
  matches: { guide: string; file: string; line: number; heading?: string; text: string }[];
  /** The words looked for, without case or accents, to mark them in each line. */
  words: string[];
}

/** What importing a skill folder did. */
export interface GuideImport {
  name: string;
  status: 'created' | 'replaced';
  files: number;
  characters: number;
  skipped: { path: string; reason: GuideFileProblem }[];
}

/** An organization's assistant settings: what a change to them answers with. */
export interface AiSettings {
  configured: boolean;
  key_hint: string | null;
  provider: AiProvider;
  /** The API's address, for another provider's model. */
  base_url: string | null;
  model: string;
  /** The prices the organization gave, in US dollars per million tokens: another provider's model's, or a Claude model's the platform does not know. */
  price_input: number | null;
  price_output: number | null;
  team_monthly_limit_usd: number;
  /** The assistant may hand side questions to helpers, which explore with the model of the explore task. */
  delegation?: boolean;
  updated_at: string | null;
  /** The Claude models offered by name; any other the API has can be written. */
  models: { id: string; label: string }[];
  /** Where the organization's models run, each with its own key. */
  providers: AiProviderView[];
  /** The model of each task. */
  roles: Record<AiRole, string | null>;
  /** The teams that may choose only some of the offered models, by slug. */
  team_models: Record<string, string[]>;
}

/** An organization's assistant settings, with what each of its teams spent this month against its limit. */
export interface OrganizationAi extends AiSettings {
  teams: { team: string; name: string; used_usd: number; limit_usd: number | null }[];
}

/** What an organization's assistant cost in one month. */
export interface AiSpending {
  /** YYYY-MM. */
  month: string;
  total_usd: number;
  calls: number;
  days: { day: string; usd: number }[];
  teams: { team: string; name: string; usd: number }[];
  people: { name: string | null; email: string | null; usd: number }[];
  models: { model: string; provider: AiProvider | null; usd: number; calls: number }[];
  purposes: { purpose: AiRole | 'probe' | 'eval' | null; usd: number }[];
  tokens: { input: number; output: number; cache_read: number; cache_write: number };
}

/** The monthly check of a team's verified answers: on or off, who it runs as, and when it last ran. */
export interface MonthlyChecks {
  on: boolean;
  by: string | null;
  last_run_at: string | null;
}

/** A team's reference questions asked again with a model. */
export interface TeamEvalRun {
  id: string;
  model: string;
  label: string;
  repeats: number;
  cases: number;
  started_at: string;
  finished_at: string | null;
  /** It ended before every question was asked: an error, or its server process stopped. */
  stopped?: boolean;
  passed: number;
  usd: number;
  /** Why it ran: to try a model, to check the answers after the team's guides changed, or the monthly check. */
  reason?: 'model' | 'guide' | 'monthly';
  /** The assistant could hand side questions to helpers in this run. */
  delegation?: boolean;
  /** The person reading started it: its answers are their conversations, theirs to open. */
  mine?: boolean;
  /** Of the verified answers asked again, how many, and how many gave the same figures. */
  verified?: number;
  unchanged?: number;
  results: {
    /** The reference question's conversation. */
    case_id?: string;
    question: string;
    attempt: number;
    passed: boolean;
    checks: { answered: boolean; cited: boolean; no_error: boolean; within_budget: boolean };
    /** The share of the reference figures found again; null when the reference has none. */
    figures: number | null;
    usd: number;
    steps: number;
    seconds: number;
    conversation_id: string | null;
    /** A verified answer against the new one, by arithmetic: same, differs, or failed (no answer); null when not verified. */
    verdict?: Verdict | null;
    compared?: ComparedFigure[] | null;
  }[];
}

export interface AiModelView {
  id: string;
  /** As the provider writes it. */
  model: string;
  label: string;
  /** What people see: the label, Claude's name, or the model. */
  name: string;
  price_input: number | null;
  price_output: number | null;
  /** People may choose it for a conversation. */
  offered: boolean;
  /** What it costs is known; if not, its use is counted at the highest price the platform knows. */
  priced: boolean;
  /** The most output tokens it gives, when the admin (or Claude's API) said. */
  max_output_tokens: number | null;
  /** Its last test, and when it ran. */
  probe: ProbeCheck[] | null;
  probed_at: string | null;
}

/** The Claude models a provider's key may use now, as Anthropic's API lists them. */
export interface ClaudeModelNames {
  models: { id: string; label: string }[];
}

export interface AiProviderView {
  id: string;
  name: string;
  kind: AiProvider;
  /** What an OpenAI-compatible server takes. */
  server: ServerKind;
  base_url: string | null;
  key_hint: string | null;
  updated_at: string;
  models: AiModelView[];
}

/** How an area queries a connection when not with the team's database user: one of its own, or none. */
export interface AreaConnectionAccess {
  area: string;
  area_name: string;
  access: 'own' | 'none';
  username: string | null;
  /** What that database user may do besides reading. */
  powers: CredentialPower[];
}

export interface OrganizationAdmin {
  id: string;
  name: string;
  mail: boolean;
  admins: { email: string; name: string }[];
  invitations: Invitation[];
  teams: { id: string; name: string; members: number; leads: string[] }[];
  /** Whether people may create share links, and how many work now. */
  share_links: boolean;
  /** Its teams may post outside the platform (Slack, Teams, a webhook). */
  channels: boolean;
  /** Whether its teams' leads see who read each dashboard, or counts only. */
  usage_names: boolean;
  /** Members who sign in with a password also need a code from an app. */
  require_two_factor?: boolean;
  /** How long a session may go unused and a personal token may last. */
  sessions?: SessionLimits;
  /** The networks its people may sign in from (addresses or ranges), none for anywhere; and the address the server sees for this person. */
  allowed_networks?: string[];
  your_address?: string | null;
  /** How long it keeps assistant conversations, the query log and the activity log, in days; null as long as it exists. */
  retention?: Retention;
  active_share_links: number;
  /** Email domains scheduled deliveries may go to outside the teams, and how many addresses get them. */
  delivery_domains: string[];
  outside_recipients: number;
  design_systems: DesignSystem[];
  /** Themes plugins offer, to add as design systems. */
  plugin_themes?: PluginTheme[];
  /** Email domains the organization showed are its own, or is showing: single sign-on names only verified ones. */
  domains?: OrgDomain[];
  /** This person administers the installation: they may accept a domain without its DNS record. */
  can_verify_by_hand?: boolean;
  /** The organization's single sign-on, null when it has none; the redirect URI its provider must know. */
  sso: SsoSettings | null;
  sso_redirect_uri: string;
  sso_service_provider: ServiceProvider;
  /** The organization's directory (SCIM): its address, its token, and the people and groups it keeps. */
  scim?: ScimStatus;
}

/** An email domain of an organization: verified, or waiting for the TXT record that shows it is theirs. */
export interface OrgDomain {
  domain: string;
  verified: boolean;
  verified_at: string | null;
  /** By its TXT record, by an installation admin, or named by single sign-on before domains were verified. */
  method: 'dns' | 'admin' | 'earlier' | null;
  record: { type: 'TXT'; name: string; value: string } | null;
}

export interface ScimStatus {
  url: string;
  token: { prefix: string; created_at: string; last_used_at: string | null } | null;
  people: { active: number; inactive: number };
  groups: number;
  /** It works within the single sign-on's domains, with its group rules: without one it refuses. */
  ready: boolean;
}

/** A theme a plugin offers, to add as a design system of the organization. */
export interface PluginTheme {
  plugin: string;
  plugin_title: string;
  id: string;
  name: string;
  description: string;
  tokens: DesignTokens;
  /** Its name and description, and its plugin's title, in other languages (localized). */
  texts?: PluginTexts<'name' | 'description'>;
  plugin_texts?: PluginTexts<'title' | 'description'>;
}

export interface SsoSettings {
  protocol: SsoProtocol;
  /** OpenID Connect: the issuer. SAML: the provider's entity id. */
  issuer: string;
  client_id: string;
  has_secret: boolean;
  label: string;
  domains: string[];
  groups_claim: string;
  rules: SsoRule[];
  required: boolean;
  enabled: boolean;
  redirect_uri: string;
  /** SAML: where people sign in at the provider, where its metadata was read from, and its certificates. */
  saml: { sso_url: string; metadata_url: string; certificates: { subject: string; valid_to: string; expired: boolean }[] } | null;
  service_provider: ServiceProvider;
  updated_at: string;
}

export interface SsoInput {
  protocol: SsoProtocol;
  issuer: string;
  client_id: string;
  /** Empty: keep the one saved. */
  client_secret: string;
  /** SAML, one of three: the address of the provider's metadata, its metadata pasted, or its entity id, sign-in address and certificate. */
  metadata_url?: string;
  metadata_xml?: string;
  entity_id?: string;
  sso_url?: string;
  /** Empty: keep the ones saved. */
  certificate?: string;
  label: string;
  domains: string;
  groups_claim: string;
  rules: SsoRule[];
  required: boolean;
  enabled: boolean;
}

export interface InstallationAdmin {
  mail: boolean;
  organizations: { id: string; name: string; teams: number; admins: string[] }[];
}

/** A person of the installation, as its admin lists them. */
export interface InstallationPerson {
  email: string;
  name: string;
  installation_admin: boolean;
  active: boolean;
  deactivated?: boolean;
  teams: string[];
  admin_of: string[];
}

export interface DatabaseAgent {
  name: string;
  prefix: string;
  created_at: string;
  last_seen_at: string | null;
  /** It asked for work in the last 45 seconds. */
  online: boolean;
  version: string | null;
  host: string | null;
  /** The addresses it says it reaches. */
  allow: string[];
  connections: string[];
}

/** What a credential reaches and may do: the databases it reads, and what it can do besides reading (null: its server does not tell). */
export interface ConnectionReach {
  databases: string[];
  powers: CredentialPower[] | null;
}

export interface ConnectionInput {
  name?: string;
  url?: string;
  username?: string;
  password?: string;
  /** The team's agent that reaches it; '' for none (the platform reaches it itself). */
  agent?: string;
  databases?: string[];
  timeout_s?: number;
  max_rows?: number;
  max_concurrent?: number;
}

/** What a plugin adds, in the gallery's words. */
export type PluginAdds = 'components' | 'themes' | 'connectors' | 'formats' | 'templates' | 'guides' | 'files';

/** The installation's plugins and its gallery, for the installation's admins. */
export interface PluginsAdmin {
  installed: {
    name: string;
    version: string;
    title: string;
    description: string;
    /** Its title and description in other languages (localized). */
    texts?: PluginTexts<'title' | 'description'>;
    source: 'shipped' | 'installed';
    adds: PluginAdds[];
    server: boolean;
    server_runs: boolean;
    /** Removed from the folder: it goes at the next start. */
    removed: boolean;
    /** Another version on disk: it loads at the next start. */
    next_version: string | null;
  }[];
  /** On disk and not running: installed since the server started, or skipped when it started (and why). */
  pending: { name: string; version: string; skipped: string | null }[];
  gallery: {
    url: string;
    /** Whether its list is signed with a key the installation trusts; null when it could not be read. */
    signed: boolean | null;
    error: string | null;
    problems: string[];
    plugins: {
      name: string;
      version: string;
      title: string;
      description: string;
      author?: string;
      homepage?: string;
      license?: string;
      adds: PluginAdds[];
      server: boolean;
      status: 'available' | 'installed' | 'update' | 'shipped';
    }[];
  } | null;
  server_plugins: string[];
}

/** A team's checks of the assistant: its runs, its reference questions, and what starting one may use. */
export interface TeamEvals {
  runs: TeamEvalRun[];
  /** The person reading may start one: they are a member of the team, whose access the questions run with. */
  can_start?: boolean;
  cases: number;
  verified?: number;
  analysis_model?: string | null;
  models: { id: string; label: string; provider: string }[];
  max_usd_per_question: number;
  max_repeats: number;
  /** The verified answers asked again on the first of each month: on or off, and as whom. */
  monthly?: MonthlyChecks;
}

/** The installation's people, a page at a time: next is where the following page starts (null: none). */
export interface PeoplePage {
  people: InstallationPerson[];
  next: string | null;
}

/** A team created or renamed in an organization: ref is the address its pages use. */
export interface TeamCreated {
  id: string;
  name: string;
  ref: string;
}

/** A plugin installed from the gallery: replaced is the version it took the place of; server_runs, whether its server code runs here. */
export interface PluginInstalled {
  name: string;
  version: string;
  replaced: string | null;
  server: boolean;
  server_runs: boolean;
}

/** A link to set a new password, made by an administrator of the installation for someone to pass on. */
export interface ResetLink {
  email: string;
  url: string;
  expires_at: string;
}

/** A token for a database agent, shown once, with the platform's public address the agent calls. */
export interface AgentToken {
  name: string;
  token: string;
  prefix: string;
  url: string;
}

/** A token for SCIM, shown once. */
export interface ScimToken {
  token: string;
  prefix: string;
}

/** Where the activity log now also goes, and the key that signs what is sent there, shown once. */
export interface AuditSinkSet {
  host: string;
  signing_key: string;
}

/** A channel saved: signing_key is shown once, when a webhook gets a new one. */
export interface ChannelSaved {
  id: string;
  name: string;
  kind: ChannelKind;
  host: string;
  events: ChannelEvent[];
  signing_key?: string;
}

/** A token for a service account, shown once, with the addresses it is used at. */
export interface CreatedServiceToken {
  token: string;
  prefix: string;
  expires_at: string | null;
  scope: 'mcp' | 'api';
  read_only: boolean;
  account: string;
  mcp_url: string;
  api_url: string;
}

/** A scheduled delivery or investigation now running as someone else (null: as whoever set it). */
export interface RunAsChanged {
  id: string;
  what: string;
  runs_as: RunsAs | null;
}

/** A guide created or updated. */
export interface GuideSaved {
  name: string;
  status: 'created' | 'updated';
}

/** A run of the team's reference questions, started: max_usd is what it may spend at most. */
export interface EvalStarted {
  id: string;
  cases: number;
  max_usd: number;
}

/** An application added: needs_account when each person signs in to it with their own account. */
export interface AppCreated {
  ok: true;
  tools: number;
  needs_account?: true;
}
