/**
 * The HTTP API's contract (see access.ts): dashboards as the library and the
 * page read them, their data, versions, texts and access, the components a
 * page can use, pages made outside the platform, and the changes made by
 * touching a page.
 */

import type { AttributeSyntax } from '../attribute-syntax.js';
import type { RenderMessage, SourcePayload } from '../frame-protocol.js';
import type { Language } from '../languages.js';
import type { Look, Width } from '../template.js';
import type { Role, Visibility } from './access.js';
import type { BlockChanges } from './chat.js';
import type { DesignSystemInfo } from './design.js';
import type { TeamEvent } from './events.js';
import type { Metric } from './metrics.js';

/** The rows a data source gave a page, or why it gave none: what the frame is sent. */
export type SourceData = SourcePayload;

/** Which dashboards of the team a list shows. */
export type DashboardScope = 'mine' | 'team' | 'shared' | 'favourites' | 'archived' | 'all';

/** An image uploaded to a dashboard (GET /api/dashboards/:name/assets): its id is what pt-image's src names. */
export interface AssetInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
  created_at: string;
  /** The latest draft or the published version shows it: it cannot be taken away until the page stops showing it. */
  used?: boolean;
  /** The logo of the design system the dashboard is drawn with (id "logo"): picked as any image, changed by the organization's admins. */
  design?: boolean;
}

/** A block of a template's page, as its picture in the gallery draws it: no data. */
export interface LayoutBlock {
  label: string;
  width: Width;
  kind: 'figures' | 'chart' | 'table' | 'text';
}

/** A change made by touching the dashboard, without AI (POST /api/dashboards/:name/edit). */
export type TouchEdit =
  | { op: 'text'; node: number; text: string }
  | { op: 'move'; block: string; target: string; place: 'before' | 'after' }
  | { op: 'width'; block: string; width: Width }
  | { op: 'duplicate'; block: string }
  | { op: 'remove'; block: string }
  | { op: 'look'; look: Look }
  | { op: 'assumptions'; keep: string[] }
  /** A component's attributes set by hand: a value each, or null to take one out. */
  | { op: 'attrs'; node: number; attrs: Record<string, string | null> }
  /** What a block measures and how to read it; empty takes it out. */
  | { op: 'describe'; block: string; text: string }
  /** A rule of the page switched off, or on again. */
  | { op: 'rule'; node: number; rule: 'if' | 'when'; on: boolean }
  /** A block added by hand from the library: after a block (or last), on a source of the page or a new one on a dataset. */
  | { op: 'insert'; block: string; after: string | null; width: Width; tab?: string; html: string; source?: { name: string; dataset: string } };

/** A team's own component in the team's settings: its approved version and any waiting for review. */
export interface OwnComponentSummary {
  tag: string;
  title: string;
  description: string;
  approved: { version: number; by: string | null; at: string | null } | null;
  pending: { version: number; by: string | null; at: string } | null;
  rejected: { version: number; note: string | null } | null;
}

export interface OwnComponentAttribute {
  type: string;
  description: string;
  required?: boolean;
  values?: string[];
  of?: string;
}

/** One version of a team's component, for its review. */
export interface OwnComponentVersion {
  version: number;
  status: 'pending' | 'approved' | 'rejected' | 'replaced';
  spec: {
    title: string;
    description: string;
    attributes: Record<string, OwnComponentAttribute>;
    example: string;
    sample: Record<string, { columns: { name: string; type: string }[]; rows: unknown[][] }>;
  };
  code: string;
  proposed_by: string | null;
  proposed_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  /** Its script alone, to draw its example: by address and hash. */
  frame: FrameComponents | null;
}

/** A team's own component with every version of it, newest first: what a lead reviews. */
export interface OwnComponentDetail {
  tag: string;
  versions: OwnComponentVersion[];
}

/** Where the frame gets the team's own components, and the hash its policy allows. */
export interface FrameComponents {
  src: string;
  sha256: string;
}

export interface DashboardSummary {
  name: string;
  title: string;
  owner: string;
  mine: boolean;
  visibility: Visibility;
  /** Who edits it: whoever the role and visibility allow, or only the people listed (and the team's leads). */
  edit_policy: 'role' | 'listed';
  /** Its owner or a team lead: can change who sees and edits it. */
  can_share: boolean;
  area: { id: string; name: string } | null;
  published: boolean;
  unpublished_changes: boolean;
  can_edit: boolean;
  /** Can archive and restore it: whoever can edit it, or a team lead when its owner left the team. */
  can_manage: boolean;
  /** Its owner, or a team lead for a team dashboard: can delete it once archived. */
  can_delete: boolean;
  draft_version: number;
  published_version: number | null;
  updated_at: string;
  archived: boolean;
  archived_at: string | null;
  archived_by: string | null;
  /** Offered as a template of the team: what it is good for, who offered it and when. */
  template: { note: string; by: string | null; at: string } | null;
  /** Among the person's favourites; when they last opened it (null: never). */
  favourite: boolean;
  opened_at: string | null;
}

/** A dashboard of the team offered as a template. */
export interface TeamTemplate {
  name: string;
  title: string;
  description: string | null;
  note: string;
  by: string | null;
  at: string;
  area: { id: string; name: string } | null;
  layout: LayoutBlock[];
}

/** A template another team of the organization shares with this one. */
export interface SharedTemplate {
  id: string;
  title: string;
  team: string;
  shared_by: string | null;
  shared_at: string;
  description: string | null;
  layout: LayoutBlock[];
}

/** Who sees and edits a dashboard: for its owner and the team's leads. */
export interface DashboardAccess {
  name: string;
  visibility: Visibility;
  edit_policy: 'role' | 'listed';
  area: { id: string; name: string } | null;
  owner: string;
  /** The person asking owns it. */
  mine: boolean;
  /** It has a published version (and is not archived). */
  published: boolean;
  /** Every member of the team, with what they were granted and what they can do with it. */
  members: { email: string; name: string; role: Role; owner: boolean; in_area: boolean; grant: 'view' | 'edit' | null; sees: boolean; edits: boolean }[];
}

/** What changes from one version of a dashboard to another, by its blocks. */
export interface DashboardComparison {
  from: number;
  to: number;
  changes: BlockChanges;
}

/** A dashboard's versions, newest first, and what each changed. */
export interface DashboardVersions {
  draft: number;
  published: number | null;
  /** Older versions are left: ask with before. */
  more?: boolean;
  versions: { number: number; author: string | null; source: 'web' | 'ai' | 'mcp' | 'import'; saved_at: string; changes: BlockChanges }[];
}

export type DashboardFilter =
  | { name: string; type: 'date_range'; label?: string; default?: string; tabs?: string[] }
  | { name: string; type: 'list'; label?: string; tabs?: string[]; options: { data: string; column: string; count?: string }; multiple?: boolean; default?: string[] }
  | { name: string; type: 'search'; label?: string; placeholder?: string; tabs?: string[] }
  | { name: string; type: 'number_range'; label?: string; min?: number; max?: number; step?: number; unit?: string; tabs?: string[] }
  | { name: string; type: 'parameter'; label?: string; default: number; min?: number; max?: number; step?: number; unit?: string; tabs?: string[] };

export type FilterValues = Record<string, string | string[]>;

export interface Dashboard extends DashboardSummary {
  /** history: an earlier version, shown to editors. */
  version: { kind: 'draft' | 'published' | 'history'; number: number; author: string | null; saved_at: string };
  can_publish_team: boolean;
  /** It has an area and this person may publish it for that area. */
  can_publish_area: boolean;
  can_publish_private: boolean;
  doc: {
    title: string;
    description?: string;
    filters?: DashboardFilter[];
    tabs?: { id: string; label: string }[];
    data?: Record<string, { dataset: string; label?: string }>;
    drill?: Record<string, { dataset: string; label?: string; inputs: string[] }>;
    /** Tables of the team's files people may change from the page. */
    edits?: Record<string, { table: string; key: string[]; columns: string[]; label?: string }>;
    look?: Look;
    /** What the assistant assumed, for an editor to check before publishing. */
    assumptions?: string[];
    html: string;
    /** A page made outside the platform draws it instead of html blocks. */
    page?: { bundle: string };
  };
  /** A page made outside the platform: where its files are, and (editors) what they are. */
  page?: OutsidePage | null;
  /** The page as the frame draws it: every element numbered, so a selection can name it. */
  frame_html: string;
  /** The images its page shows (pt-image), as data: addresses by their id. */
  assets?: Record<string, string>;
  frame_plugins: string[];
  /** Whether the person may change the data the page lets people change (its "edits"): any member but a viewer. */
  can_change_data?: boolean;
  /** List filters whose choices follow other filters: changing those clears them. */
  filter_deps?: Record<string, string[]>;
  locale: string;
  /** Currency of the page's money figures: its own, the team's or the installation's. */
  currency: string;
  /** The design system it is drawn with: the one its look names, else the team's; null: the platform's look. */
  design: DesignSystemInfo | null;
  /** The script of the team's own components as this version draws them; null: none. */
  frame_components?: FrameComponents | null;
  /** Threads of comments on its blocks still open. */
  open_comments?: number;
  /** The person's own default view (its filters and tab, as an address writes them): the page opens on it. */
  default_view?: string | null;
  /** The language it is written in, the one it is shown in when translated (null: as written), and those it has translations into. */
  language?: DashboardLanguage;
}

export interface DashboardLanguage {
  written: Language;
  translated: Language | null;
  available: Language[];
}

/** A text of the page people read: where it is first seen, and whether it is an item of a comma separated list. */
export interface PageText {
  text: string;
  where: string;
  list?: true;
}

/** The texts of a dashboard's latest draft and its translations, for editors. */
export interface DashboardTexts {
  version: number;
  language: Language;
  /** The page says its language; else it is the team's. */
  language_set: boolean;
  texts: PageText[];
  translations: Partial<Record<Language, Record<string, string>>>;
  languages: { language: Language; total: number; translated: number }[];
}

/** An attribute of a component, as its plugin's manifest describes it. */
export interface ComponentAttribute {
  type: 'string' | 'number' | 'boolean' | 'enum' | 'data' | 'column' | 'columns' | 'format' | 'condition' | 'drill' | 'edit' | 'filters' | 'tab' | 'asset';
  description: string;
  required?: boolean;
  values?: string[];
  /** For a column, columns or condition: the attribute naming the data source it reads. */
  of?: string;
  /** For a string: the small language it is written in (formats, lights, tones…), checked when the page is saved. */
  syntax?: AttributeSyntax;
  min?: number;
  max?: number;
  default?: string | number | boolean;
}

/** Where a team's data comes from, as anyone in it sees it. */
export interface TeamData {
  connections: { name: string; kind: string; databases: string[] }[];
  datasets: {
    name: string;
    certified: boolean;
    description: string;
    connection: string;
    parameters: string[];
    built_on?: string[];
    /** The tables its query reads (without their schema): what a change in the database would reach. */
    tables?: string[];
    freshness?: 'late' | 'failed' | 'empty';
    /** The daily check of its columns: some are gone or changed type, or it no longer runs. */
    columns_check?: 'changed' | 'failed';
    /** The daily check of what its rows must hold: a rule is false, or the check could not run. */
    checks?: 'failed' | 'error';
  }[];
  /** A lead: changes them in the team's settings. */
  can_manage: boolean;
  /** An editor or a lead: writes and fixes datasets by hand. */
  can_edit: boolean;
  team: string;
}

/** A component the team's dashboards can use. */
export interface ComponentSpec {
  tag: string;
  title: string;
  description: string;
  attributes: Record<string, ComponentAttribute>;
}

/** A component with its example and the sample data that example reads, to draw it in the library. */
export interface ComponentExample extends ComponentSpec {
  example: string;
  sample: Record<string, { columns: { name: string; type: string }[]; rows: unknown[][] }>;
}

/** Where a data source of a dashboard comes from. */
export interface SourceInfo {
  source: string;
  label: string;
  dataset: string;
  params: Record<string, unknown>;
  description: string | null;
  certified: boolean;
  certified_by: string | null;
  columns: { name: string; type: string }[];
  sql: string | null;
  /** How long its results are kept, in seconds: 0 not at all, null the default (five minutes). */
  cache_seconds: number | null;
  /** The datasets its query is built on, and whether a team lead certified them. */
  based_on: { name: string; certified: boolean }[];
  /** The team's metrics said on its dataset: what a figure of it means, as the team agreed it. */
  metrics: Pick<Metric, 'name' | 'title' | 'definition' | 'column' | 'aggregate' | 'where' | 'status'>[];
}

/** A page of a detail list: its rows from offset on, of total read; truncated, the data has more than was read. */
export interface DrillRows {
  label: string;
  columns: { name: string; type: string; title: string }[];
  rows: unknown[][];
  offset: number;
  total: number;
  truncated: boolean;
}

export interface DashboardData {
  /** As the server used them: a list keeps only what is among its choices now; a search is its text. */
  filters: RenderMessage['filters'];
  data: Record<string, SourceData>;
  loaded_at: string;
  /** Seconds after which the page reads its data again by itself (some of it is live); null or absent when none is. */
  refresh_seconds?: number | null;
  /** Data sources whose dataset's data is later than expected: the page says so. */
  late?: { source: string; label: string; newest: string | null; within_hours: number }[];
  /** Data sources whose dataset no longer gives some of the columns it was saved with (the daily check). */
  columns_gone?: { source: string; label: string; missing: string[] }[];
  /** The team's calendar for the days the page shows, for time charts that mark it (members only). */
  events?: TeamEvent[];
}

/** Who else has a draft open, and the newest version of it. */
export interface DraftPresence {
  draft_version: number;
  saved_by: { name: string | null; mine: boolean; assistant: boolean; at: string } | null;
  people: { id: string; name: string; editing: boolean; block: string | null }[];
}

/**
 * A page made outside the platform, as the web app shows it: the address of
 * its first file (which expires), the frame's sandbox, and whether a team lead
 * allowed it to reach other sites and open links. Editors also get what it is
 * made of.
 */
export interface OutsidePage {
  src: string;
  sandbox: string;
  allowed: boolean;
  bundle?: string;
  entry?: string;
  sites?: string[];
  size?: number;
  files?: { path: string; size: number }[];
  allowed_by?: string | null;
  allowed_at?: string | null;
  can_allow?: boolean;
}

/** A page made outside the platform waiting for a lead, in the team's settings. */
export interface PendingPage {
  bundle: string;
  dashboard: string;
  title: string;
  owner: string | null;
  uploaded_at: string;
  entry: string;
  sites: string[];
  size: number;
  files: { path: string; size: number }[];
  /** Where its files are: the folder each file's path goes after. */
  folder: string;
}

/** What uploading a page made outside the platform gave. */
export interface PageSaved {
  name: string;
  title: string;
  status: 'created' | 'updated' | 'unchanged';
  version: number;
  page: { bundle: string; entry: string; files: number; sites: string[]; allowed: boolean };
  skipped: { path: string; reason: 'type' | 'too_large' | 'hidden' | 'path' | 'duplicate' }[];
}

/** Translations set by hand, saved as a new draft (unchanged: nothing to save); ignored, the texts the page does not have. */
export interface TextsSaved {
  version: number;
  status: 'created' | 'updated' | 'unchanged';
  ignored: number;
}

/** A draft translated by the team's model: how many texts it translated, and how many it left out because they would break the page. */
export interface TextsTranslated {
  version: number;
  status: 'created' | 'updated' | 'unchanged';
  translated: number;
  skipped: number;
}

/** A dashboard just published: for whom, and which version. */
export interface Published {
  name: string;
  visibility: Visibility;
  version: number;
}

/** A row changed from the page in a table of the team's files: added (inserted) or changed, and how many rows the table has now. */
export interface DataEdited {
  table: string;
  inserted: boolean;
  rows: number;
}

/** A dashboard the person opened lately in this team: at is when. */
export interface RecentDashboard {
  name: string;
  title: string;
  at: string;
}

/** A private copy of a dashboard, made for the caller: from is the dashboard it was copied from. */
export interface DashboardCopy {
  name: string;
  title: string;
  version: number;
  from: string;
}
