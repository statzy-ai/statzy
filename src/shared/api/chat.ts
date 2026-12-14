/**
 * The HTTP API's contract (see access.ts): the assistant's conversations, the
 * events of an answer as it streams, and analyses.
 */

import type { AiRole } from '../ai.js';
import type { MentionKind, NoticeCode } from '../chat.js';
import type { FrameSelection } from '../frame-protocol.js';
import type { Look } from '../template.js';
import type { FilterValues } from './dashboards.js';
import type { ExpectedFigure, FigureCandidate } from './evals.js';

export const CONVERSATION_MODES = ['build', 'analysis', 'create'] as const;
/** build: next to a dashboard. analysis: questions about the data. create: started in the creation wizard. */
export type ConversationMode = (typeof CONVERSATION_MODES)[number];

/** A question a person keeps to ask the assistant again: their words, and the kind of conversation it was asked in. */
export interface SavedQuestion {
  id: string;
  text: string;
  mode: 'build' | 'analysis';
  created_at: string;
}

/** A table or chart of an analysis, from one of its query results. Answers kept from before some fields existed lack them. */
export interface AnalysisVisual {
  evidence: string;
  kind: 'table' | 'bar' | 'line';
  title: string;
  x: string;
  y: string[];
  columns?: string[];
  where?: string[];
  sort_by?: string;
  order?: 'desc' | 'asc';
  limit?: number;
}

/** An analysis answer: conclusion, findings with their evidence and confidence, and charts. */
export interface AnalysisAnswer {
  conclusion: string;
  findings: { text: string; confidence: 'confirmed' | 'likely' | 'inconclusive'; evidence: string[] }[];
  ruled_out: { explanation: string; why: string; evidence: string[] }[];
  unverified: string[];
  next_step: string;
  /** Up to three short questions to ask next; older answers have none. */
  follow_ups?: string[];
  visuals: AnalysisVisual[];
  /** A scheduled question's condition: whether it held, and why. Its email went only when it did. */
  alert?: { holds: boolean; why: string };
}

/** A query result an analysis cites (E1, E2…). */
export interface Evidence {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  columns: { name: string; type: string }[];
  rows: unknown[][];
  truncated: boolean;
  /** Carried from an earlier investigation the analysis builds on: which, whose, its id there and when it was read. */
  origin?: { conversation: string; title: string; owner: string; evidence: string; at: string };
}

/** An earlier investigation an analysis builds on. */
export interface Crossed {
  id: string;
  title: string;
  owner: string;
  /** The turn whose note brought it in (left out by those built before it was kept). */
  turn?: number;
}

/** What readers thought of one answer: how many found it useful or not, this person's own word, and the notes. */
export interface RatingSummary {
  up: number;
  down: number;
  mine: { rating: 1 | -1; note: string | null } | null;
  notes: { name: string; rating: 1 | -1; note: string }[];
}

/** A model the team may choose for a conversation. */
export interface ModelChoice {
  id: string;
  label: string;
  /** The provider's name, as the organization gave it. */
  provider: string;
}

/** What changed between two versions of a dashboard, block by block. */
export interface BlockChanges {
  added: string[];
  changed: string[];
  removed: string[];
  /** Title, description, filters, tabs, data sources, detail lists, edits or assumptions changed. */
  settings: boolean;
  /** Blocks both versions have are in another order (only when they are). */
  moved?: true;
  /** The look (theme, density, currency, page size) changed (only when it did). */
  look?: true;
  /** Its translations, or the language it is written in, changed (only when they did). */
  texts?: true;
}

/** A dashboard the assistant made or changed in a turn: from one version to the next. */
export interface ChatChange {
  dashboard: string;
  title: string;
  from: number;
  to: number;
  blocks: BlockChanges;
}

/** The assistant's plan for a new dashboard, in plain words, to correct before it builds. Saved datasets carry their certification. */
export interface Plan {
  title: string;
  summary: string;
  sources: { dataset: string; status: 'existing' | 'new'; reads: string; counts: string; sql: string; certified: boolean }[];
  measures: { name: string; definition: string }[];
  filters: { label: string; kind: 'date_range' | 'list'; default: string }[];
  blocks: { name: string; shows: string }[];
  not_found: string[];
  assumptions: string[];
  questions: string[];
}

/** A dashboard the team's data supports, offered when exploring. */
export interface Proposal {
  title: string;
  pitch: string;
  uses: string[];
}

export type ActionStatus = 'pending' | 'running' | 'done' | 'failed' | 'rejected' | 'expired';

/** A call of an application's action tool, as the assistant proposed it: it runs only when the person confirms it. */
export interface AppAction {
  id: string;
  app: string;
  tool: string;
  title: string | null;
  args: Record<string, unknown>;
  /** A tool that only reads, held for the person because a sensitive tool of another application answered. */
  held: boolean;
  status: ActionStatus;
  /** What the application answered, or why it did not run. */
  result: string | null;
  created_at: string;
  /** Until when it may be confirmed. */
  expires_at: string;
  decided_at: string | null;
}

/** What the server streams while the assistant works. */
export type ChatEvent =
  | { type: 'turn'; turn: number; conversation: string }
  | { type: 'block'; kind: 'text' | 'progress' }
  | { type: 'text'; delta: string }
  | { type: 'progress'; delta: string }
  | { type: 'tool'; id: string; name: string }
  /** images: the pictures the tool took, as files of the conversation (GET /api/chat/:id/files/:file). */
  /** task and kept: the side question the assistant handed to a helper, and the evidence the helper kept. */
  | { type: 'tool_done'; id: string; ok: boolean; evidence?: string; images?: string[]; task?: string; kept?: string[] }
  | { type: 'analysis'; answer: AnalysisAnswer }
  /** A table or chart the assistant shows in the chat (show_visual), from one of the conversation's evidence. */
  | { type: 'visual'; visual: AnalysisVisual }
  | { type: 'plan'; plan: Plan }
  | { type: 'proposals'; proposals: Proposal[] }
  | ({ type: 'change' } & ChatChange)
  /** An action in one of the team's applications, waiting for the person to confirm or reject it. */
  | { type: 'action'; id: string; action: AppAction }
  /** The team's month, and what this conversation has cost and how many tokens its last request held. */
  | { type: 'usage'; used_usd: number; limit_usd: number; conversation_usd?: number; context_tokens?: number }
  /** code: a NoticeCode, or one a newer server sends, shown as it wrote it. */
  | { type: 'notice'; code: NoticeCode | (string & {}); message: string }
  /** params: the values in the message, for the web app's translation (as in the API's errors). */
  | { type: 'error'; code: string; message: string; params?: Record<string, string | number> }
  /** stored: the turn kept something in the conversation (the person's message and at least one answer). */
  | { type: 'done'; turn: number; stored?: boolean };

/** One thing a conversation holds, in order. The web app adds its own as a turn streams (a file just sent has no id yet). */
export type ChatItem =
  /** at: when it was asked; about: what was selected; model: the model that answered. */
  | { kind: 'user'; turn: number; text: string; at?: string; about?: string; model?: string }
  /** What a turn said as it went (the assistant was stopped, the budget is spent), and its error. */
  | { kind: 'notice'; turn: number; code: string; message: string }
  | { kind: 'error'; turn: number; code?: string; message: string; params?: Record<string, string | number> }
  | { kind: 'text'; turn: number; text: string }
  | { kind: 'progress'; turn: number; text: string }
  /** images: pictures the tool took (the assistant looking at a dashboard), as files of the conversation. */
  /** task and kept: the side question the assistant handed to a helper, and the evidence the helper kept. */
  | { kind: 'tool'; turn: number; id: string; name: string; ok: boolean | null; evidence?: string; images?: string[]; task?: string; kept?: string[] }
  /** rating: what readers thought of it (added when the conversation is read). */
  | { kind: 'analysis'; turn: number; answer: AnalysisAnswer; rating?: RatingSummary }
  | { kind: 'visual'; turn: number; visual: AnalysisVisual }
  | { kind: 'file'; turn: number; id?: string; name: string; media_type: string; file_kind: 'image' | 'pdf' | 'text' }
  | { kind: 'plan'; turn: number; plan: Plan }
  | { kind: 'proposals'; turn: number; proposals: Proposal[] }
  /** undoable: nothing was saved after it and the dashboard existed before. */
  | ({ kind: 'change'; turn: number; undoable: boolean; undone: boolean } & ChatChange)
  | { kind: 'action'; turn: number; id: string; action: AppAction };

/** A conversation in its owner's list. */
export interface ConversationListItem {
  id: string;
  title: string;
  /** The dashboard it is about, while it exists. */
  dashboard: string | null;
  mode: ConversationMode;
  updated_at: string;
  pinned: boolean;
  /** An investigation shared with the team. */
  shared: boolean;
  /** The assistant is answering in it now. */
  running: boolean;
  /** Branched from another conversation. */
  forked: boolean;
}

/** A team's assistant spending this month, in US dollars. */
export interface AiUsage {
  enabled: boolean;
  used_usd: number;
  limit_usd: number;
  default_limit: boolean;
}

/** The creation wizard's choices, sent with each of its messages. */
export interface WizardChoices {
  phase: 'propose' | 'plan' | 'build';
  start?: 'describe' | 'report' | 'template' | 'explore';
  connection?: string;
  template?: { dashboard: string } | { shared: string } | { plugin: string; id: string } | { starter: string };
  look?: Look;
}

export interface CreateOptions {
  connections: { name: string; kind: string; databases: string[] }[];
  datasets: number;
  certified: number;
  can_save_datasets: boolean;
  starters: string[];
  /** Templates other teams of the organization share with this one. */
  shared_templates: { id: string; title: string; team: string }[];
}

export interface Conversation {
  id: string;
  title: string;
  mode: ConversationMode;
  /** The model the person chose; null follows its task's. */
  model_id?: string | null;
  /** What it has cost so far and how many tokens its last request held: for its owner. */
  usage?: ConversationUsage;
  /** The conversation it was branched from, while its owner has it. */
  forked_from?: { id: string; title: string } | null;
  dashboard: string | null;
  running: boolean;
  items: ChatItem[];
  /** The person's own; false: an investigation another member shared with the team, read only. */
  mine?: boolean;
  owner?: string;
  shared?: boolean;
  /** A shared one a team lead offers as a reference question. */
  reference?: boolean;
  can_reference?: boolean;
  /** How many figures a lead verified its answer must give again (a reference question). */
  verified?: number;
  /** The earlier investigations it builds on. */
  crossed?: Crossed[];
  /** It read a sensitive tool of the team's applications: it is not shared with the team. */
  sensitive?: boolean;
}

/** A conversation without its transcript: its first question, and whether it shows anything (GET …?items=none). */
export type ConversationBrief = Omit<Conversation, 'items'> & { question: string; has_items: boolean };

/** An investigation shared in the team. */
export interface SharedInvestigation {
  id: string;
  title: string;
  owner: string;
  mine: boolean;
  shared_at: string;
  reference: boolean;
  /** The question it asked, whole, to ask it again. */
  question: string;
  up: number;
  down: number;
}

export interface ConversationUsage {
  usd: number;
  context_tokens: number;
}

export interface ModelChoices {
  /** The models people may choose; the picker shows only when there is a choice. */
  models: ModelChoice[];
  /** The model each task uses when nobody chooses. */
  defaults: Partial<Record<AiRole, ModelChoice>>;
}

/** Where the person is, so the assistant knows what "this chart" means. */
export interface ChatContext {
  dashboard?: string;
  version?: 'draft' | 'published' | number;
  tab?: string;
  filters?: FilterValues;
  language?: string;
  /** What is selected: which element and what it showed. The server reads the element from the page. */
  selection?: Pick<FrameSelection, 'node' | 'text' | 'rows' | 'point'>;
  /** The creation wizard's step and choices. */
  wizard?: WizardChoices;
  /** What the message names with @: the server finds each as the person may see it. */
  mentions?: Mention[];
}

/** A thing a message names with @. */
export interface Mention {
  kind: MentionKind;
  name: string;
}

/** What a person may name with @: the team's datasets, the dashboards they see, the team's guides. */
export interface Mentionables {
  datasets: { name: string; certified: boolean; description: string }[];
  dashboards: { name: string; title: string }[];
  guides: { name: string; description: string }[];
}

export interface UploadedFile {
  id: string;
  name: string;
  kind: 'image' | 'pdf' | 'text';
  size: number;
}

/** The person's conversations, newest first, a page at a time: next is where the following page starts (null: none). */
export interface ConversationPage {
  conversations: ConversationListItem[];
  next: string | null;
}

/** The investigations shared in the team, reference questions first, a page at a time. */
export interface SharedInvestigationPage {
  investigations: SharedInvestigation[];
  next: string | null;
}

/** A table or chart of an answer pinned to a dashboard: the draft it made, the version it came from, its block and dataset. */
export interface Pinned {
  dashboard: string;
  version: number;
  from: number;
  block: string;
  dataset: string;
}

/** What a lead may verify of an answer: the figures it gave, the ones already expected, its question and whether it names a period. */
export interface AnswerFigures {
  candidates: FigureCandidate[];
  expected: ExpectedFigure[];
  question: string;
  names_period: boolean;
}

/** A dashboard change of a turn undone: the draft saved without it. */
export interface TurnUndone {
  dashboard: string;
  version: number;
}
