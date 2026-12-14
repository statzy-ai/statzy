/**
 * The HTTP API's contract (see access.ts): scheduled deliveries, their alerts
 * and scheduled investigations.
 */

import type { Aggregate } from '../template.js';

export const FREQUENCIES = ['hourly', 'daily', 'weekdays', 'weekly', 'monthly'] as const;
/** How often a delivery goes out: every day, Monday to Friday, one day a week or one day a month; an alert may be checked every hour. */
export type Frequency = (typeof FREQUENCIES)[number];

export const ALERT_OPERATORS = ['above', 'at_least', 'below', 'at_most', 'equals', 'not_equals'] as const;
export type AlertOperator = (typeof ALERT_OPERATORS)[number];

/** A figure of the dashboard's data an alert watches: an aggregate of a column (none: the rows, counted) of one of its sources. */
export interface FigureRef {
  source: string;
  /** Null to count the rows. */
  column: string | null;
  aggregate: Aggregate;
  /** The name people see: the page's label for one of its key figures. */
  label: string | null;
  /** The figure's format on the page, such as money:EUR. */
  format: string | null;
  /** Rows go in the order of this column first (a trend's x), so first and last are the earliest and latest. */
  order: string | null;
  /** Only the rows that match, as the page's figure reads them (where="is_total == 0"); left out by alerts saved before it existed. */
  where?: string | null;
  /** The column with the previous period's value (a key figure's compare): what its change is worked out against. */
  compare?: string | null;
}

/** How unusual a value must be to count, from the fewest false alarms (low) to the most findings (high). */
export const SENSITIVITIES = ['low', 'medium', 'high'] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

/** Which way a change counts: a rise, a fall, or either. */
export const CHANGE_DIRECTIONS = ['up', 'down', 'either'] as const;
export type ChangeDirection = (typeof CHANGE_DIRECTIONS)[number];

/**
 * What a value is compared with to say whether it is unusual: every earlier point, the earlier points of the same
 * day of the week (a weekly rhythm), or the same weekday when the series has enough of them and every point otherwise.
 */
export const UNUSUAL_BY = ['auto', 'weekday', 'all'] as const;
export type UnusualBy = (typeof UNUSUAL_BY)[number];

/** Most figures one watch covers. */
export const MAX_WATCHED = 20;

/** Earlier points an unusual value needs to be told: with fewer, a figure is not checked yet. */
export const MIN_HISTORY = 8;

/** How an alert tells: again at every check while it holds (repeat), and once more when it stops holding (recovery). */
interface Notify {
  repeat: boolean;
  recovery: boolean;
  /**
   * When it fires, the assistant looks for why (an analysis, at most once a day, from the team's budget) and its
   * answer goes under the alert. Only for a change, an unusual value or a watch.
   */
  explain?: boolean;
}

/**
 * What makes a delivery an alert: a figure against a threshold, two figures that should match (a reconciliation
 * check), a figure that changed more than a share against its previous period, a value unusual for its series, or a
 * watch over the page's figures (each one's change or unusual value), told in one message.
 */
export type AlertCondition =
  | (Notify & { kind: 'threshold'; figure: FigureRef; op: AlertOperator; value: number })
  /** It holds when the two figures differ by more than the tolerance. */
  | (Notify & { kind: 'match'; figure: FigureRef; other: FigureRef; tolerance: number; unit: 'percent' | 'absolute' })
  /** It holds when the figure moved by percent or more against its previous period (or the point before), that way. */
  | (Notify & { kind: 'change'; figure: FigureRef; direction: ChangeDirection; percent: number })
  /** It holds when the latest point of the figure's series is far from what its earlier points make usual. */
  | (Notify & { kind: 'unusual'; figure: FigureRef; sensitivity: Sensitivity; by: UnusualBy })
  /** It holds when any figure watched is unusual (a series) or changed by percent or more (one with a previous period). */
  | (Notify & { kind: 'watch'; figures: FigureRef[]; sensitivity: Sensitivity; percent: number });

/**
 * mixed_currencies: the rows it adds up are in several currencies, so their sum means nothing (the page says "Mixed
 * currencies"). too_few_points: its series has too short a history to tell what is usual. no_previous: there is no
 * previous value to work a change out against.
 */
export type FigureProblem = 'source_failed' | 'no_column' | 'no_value' | 'mixed_currencies' | 'too_few_points' | 'no_previous';

/** What a check found for one figure of a change, an unusual value or a watch. */
export interface CheckFinding {
  /** Which figure of the condition, by its place. */
  figure: number;
  kind: 'change' | 'unusual';
  /** It is what the condition looks for. */
  fired: boolean;
  /** The value checked, as the figure shows it: the latest point, or the figure. */
  latest: string;
  /** For a change: how much, as the page writes it (▲ 12.3 %), against what, and what that was. */
  change?: string;
  against?: 'previous' | 'point';
  previous?: string;
  /** For an unusual value: the usual value (the median of the points compared) and the range values stay in. */
  usual?: string;
  range?: { low: string; high: string };
  /** Compared with the same weekday only. */
  weekday?: boolean;
  /** The point it is about, by its x (such as 2026-12-10). */
  at?: string | null;
  /** What the team's calendar says about that day, when it says something. */
  events?: string[];
  /** Why it could not be checked. */
  problem?: FigureProblem | null;
  /** For too_few_points: how many earlier points there were, of how many needed. */
  points?: number;
}

/** One check of an alert, for its history: when, and whether its condition held (null: it could not be checked). */
export interface CheckMark {
  at: string;
  holds: boolean | null;
}

/** A figure as a check read it; problem says why it has no value. */
export interface FigureValue {
  label: string | null;
  value: number | null;
  /** As the page shows it. */
  text: string;
  problem: FigureProblem | null;
  /** The column that is not there, for no_column. */
  missing?: string;
}

/** Why a delivery's last run failed: the web app says it in the person's language. */
export type ScheduleError = 'owner_left' | 'no_access' | 'unpublished' | 'no_recipients' | 'send_failed' | 'data_failed' | 'pdf_failed' | 'figure_failed' | 'channel_failed' | 'channels_off';

/** Why a scheduled investigation's last run failed. */
export type InvestigationError = 'owner_left' | 'no_ai' | 'no_recipients' | 'budget' | 'no_answer' | 'failed' | 'send_failed' | 'channel_failed' | 'channels_off';

/** A condition checked against the data: whether it holds (null: it could not be told), the figures, the threshold as they show it. */
export interface AlertCheck {
  values: FigureValue[];
  holds: boolean | null;
  difference: { text: string; percent: string | null } | null;
  limit: string;
  /** For a change, an unusual value or a watch: what was found for each figure. */
  findings?: CheckFinding[];
}

/** A scheduled delivery of a dashboard by email. */
export interface Schedule {
  id: string;
  frequency: Frequency;
  /** 1 (Monday) to 7 (Sunday), for weekly. */
  weekday: number | null;
  /** 1 to 28, for monthly. */
  month_day: number | null;
  /** 0 to 23, in the team's time zone. */
  hour: number;
  filters: Record<string, string | string[]>;
  attach_csv: boolean;
  /** The format its data goes in: csv, or one a plugin adds (xlsx). */
  data_format?: string;
  /** The dashboard goes printed as a PDF. */
  attach_pdf: boolean;
  paused: boolean;
  recipients: { email: string; name: string }[];
  /** The team's channels it is also posted to. */
  channels: { id: string; name: string; kind: string }[];
  /** It starts with what changed, in words, written by the assistant from its figures. */
  summary?: boolean;
  /** Addresses outside the team; one whose domain the organization no longer approves is skipped. */
  outside: { email: string; allowed: boolean }[];
  created_by: string;
  mine: boolean;
  can_change: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  /** checked: an alert was checked and nothing called for an email. */
  last_status: 'sent' | 'failed' | 'checked' | null;
  last_error: ScheduleError | null;
  /** Null for a plain delivery. */
  condition: AlertCondition | null;
  /** An alert's state: what its last check found (null: not checked yet), since when, and when it last went out. */
  alert: { state: 'ok' | 'firing' | null; since: string | null; check: AlertCheck | null; sent_at: string | null; history?: CheckMark[] } | null;
}

/** A person's own deliveries of a dashboard ("Send it to me") and what making one needs. */
export interface PersonalDeliveries {
  mail: boolean;
  pdf: boolean;
  published: boolean;
  time_zone: string;
  can_create: boolean;
  deliveries: Schedule[];
}

/** A dashboard's deliveries and what scheduling one needs. */
export interface DashboardSchedules {
  /** Email is set up in this installation. */
  mail: boolean;
  /** The server can print the dashboard as a PDF (a browser starts there). */
  pdf: boolean;
  published: boolean;
  time_zone: string;
  can_create: boolean;
  /** Members who see the published version: the people a delivery can go to. */
  audience: { email: string; name: string }[];
  filters: ({ name: string; label: string; type: 'date_range'; default: string } | { name: string; label: string; type: 'list' | 'search' })[];
  /** The relative periods a delivery may use. */
  presets: string[];
  /** Email domains outside the team a delivery may go to, as the organization approves them; none: members only. */
  outside_domains: string[];
  /** The page's key figures, which an alert can watch. */
  figures: FigureRef[];
  /** The team's metrics a data source of the page reads, as figures (named by their title). */
  metrics?: (FigureRef & { metric: string })[];
  /** Its data sources, for an alert on another figure. */
  sources: { name: string; label: string }[];
  schedules: Schedule[];
  /** The team's channels a delivery may also go to; none where the organization does not allow them. */
  channels: { id: string; name: string; kind: string }[];
  /** A delivery can start with a summary: the organization has a model for scheduled work. */
  summaries?: boolean;
}

export interface ScheduleInput {
  frequency: Frequency;
  weekday?: number | null;
  month_day?: number | null;
  hour: number;
  filters: Record<string, string | string[]>;
  recipients: string[];
  attach_csv: boolean;
  data_format?: string;
  attach_pdf: boolean;
  condition: AlertCondition | null;
  /** The team's channels it is also posted to, by id. */
  channels?: string[];
  /** Start with what changed, in words, written by the assistant from the figures. */
  summary?: boolean;
}

/** A question the analysis assistant asks again on a schedule, as the person who set it, emailing its answer. */
export interface Investigation {
  id: string;
  question: string;
  /** When to send it, in the person's words; null: every time. */
  alert_when: string | null;
  /** Each answer is shared with the team, so everyone it goes to opens it. */
  share: boolean;
  frequency: Exclude<Frequency, 'hourly'>;
  weekday: number | null;
  month_day: number | null;
  hour: number;
  paused: boolean;
  recipients: { email: string; name: string }[];
  /** The team's channels its answer is posted to as well. */
  channels: { id: string; name: string; kind: string }[];
  next_run_at: string | null;
  last_run_at: string | null;
  /** quiet: it ran, and its condition did not hold, so nothing was sent. */
  last_status: 'sent' | 'quiet' | 'failed' | null;
  last_error: InvestigationError | null;
  /** The last run's answer: a conversation of the person's. */
  last_conversation: string | null;
}

/** The person's scheduled investigations, and what setting one needs. */
export interface InvestigationsPage {
  mail: boolean;
  ai: boolean;
  time_zone: string;
  /** Members of the team: who the answers can go to. */
  audience: { email: string; name: string }[];
  /** The team's channels an answer may be posted to: none for a viewer, or where the organization turned them off. */
  channels: { id: string; name: string; kind: string }[];
  /** What one run may spend of the team's assistant budget, at most, in US dollars. */
  max_usd: number;
  max_per_person: number;
  items: Investigation[];
}

export interface InvestigationInput {
  question: string;
  alert_when: string | null;
  share: boolean;
  frequency: Exclude<Frequency, 'hourly'>;
  weekday: number | null;
  month_day: number | null;
  hour: number;
  recipients: string[];
  /** Ids of the team's channels; left out, they stay as they were. */
  channels?: string[];
  language: string;
}

/** While an alert is being set: the columns each data source may give (null: it could not be read), and the condition checked now. */
export interface AlertCheckResult {
  columns: Record<string, string[] | null>;
  check: AlertCheck | null;
}

/** A delivery the person sends to themselves, with the dashboard it is of (GET /api/me/subscriptions). */
export type PersonalDelivery = Schedule & { dashboard: string; title: string };

/** A delivery sent now to the person asking: where it went, whether the PDF could not be made, and an alert's state. */
export interface DeliveryTest {
  sent: true;
  to: string;
  pdf_failed?: true;
  holds?: boolean | null;
}
