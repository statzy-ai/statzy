/**
 * The messages between a dashboard's sandboxed frame (web/frame/runtime.ts)
 * and the page that holds it: the dashboard view, a shared link, an analysis
 * answer, a component's review, the studio's library, and the server's
 * browser (render.ts, the plugin kit's preview). Typed once here; no
 * dependencies, so the frame's bundle does not grow.
 */

import type { TeamEvent } from './api/events.js';
import type { DesignTokens } from './design.js';
import type { Look } from './template.js';

/** A data source as the frame gets it: its columns and rows, or why it could not be read. */
export type SourcePayload = { columns: { name: string; type: string }[]; rows: unknown[][]; truncated: boolean } | { error: string };

/** A date filter as the frame gets it: the range, its preset and the period it is compared with. */
export type FrameDateRange = { from: string; to: string; preset: string; previous_from: string; previous_to: string };

/** A table the page lets people change: the columns that name a row, and those that change. */
export interface EditableTable {
  key: string[];
  columns: string[];
}

/** What the page sends to draw: the page's markup, its data and filters, and how to draw it. */
export interface RenderMessage {
  type: 'render';
  html: string;
  data: Record<string, SourcePayload>;
  /** Each filter as resolved: a date range, the choices of a list, the text of a search, a range of numbers, a what-if parameter's number. */
  filters: Record<string, FrameDateRange | { from: number | null; to: number | null } | string[] | string | number>;
  theme: 'light' | 'dark';
  /** How numbers and dates are written (Intl). */
  locale: string;
  /** The viewer's language, for the components' own words; without it, the locale's. */
  language?: string;
  /** Active tab, when the page has tabs: only its blocks are drawn. */
  tab?: string;
  /** Blocks the assistant just changed: they are marked so people see what moved. */
  highlight?: string[];
  /** Why those blocks are marked: changed by the assistant (left out), or not the same in the version drawn beside it. */
  highlightAs?: 'differs';
  /** The images the page shows (pt-image), as data: addresses by their id. */
  assets?: Record<string, string>;
  /** The team's calendar for the days the page shows, for time charts that mark it: to members only, never on a share link. */
  events?: TeamEvent[];
  /** Format, accent and density of the page (the frame checks it again: it comes over postMessage). */
  look?: Look;
  /** Tokens of the design system it is drawn with: colors, type, corners, cards and tables. Left out: the platform's look. */
  design?: DesignTokens;
  /** Currency of the money formats (ISO 4217). */
  currency?: string;
  /** The data is still on its way: draw the page's blocks with placeholders where the data goes. */
  skeleton?: boolean;
  /** The version of the dashboard being drawn; edits made on it carry it back. */
  rev?: number;
  /** Drawn for paper or a picture: a story or a summary shows everything at once, nothing moving. */
  still?: boolean;
  /** The most of the frame's height its host shows: past it, the page scrolls inside the frame, so nothing is cut off unseen. */
  maxHeight?: number;
  /**
   * Tables of the team's files the person looking may change from this page (its "edits"), by name. Left out when
   * they may not: a viewer, a shared link, paper.
   */
  edits?: Record<string, EditableTable>;
  /**
   * The host takes back 8 px around the frame (negative margins): the page keeps that room around its blocks, so
   * the rings and tabs drawn around them (changed, picked) are not cut off at the frame's edges.
   */
  bleed?: boolean;
  /**
   * The host passes on what the viewer clicks (an embedding link that tells its site): a click on a data point (a
   * chart's mark, a table's cell) is reported as a "click" message, besides whatever the click does in the page.
   */
  clicks?: boolean;
}

/** A click on a data point, as the frame reports it when its host asked (RenderMessage.clicks). */
export interface FrameClick {
  /** The block clicked in. */
  block: string;
  /** The component, such as pt-bar. */
  component: string;
  /** What the point shows: a bar's category, a cell's text. */
  label?: string;
  /** The column the point stands for, when it is one. */
  column?: string;
  /** The row of data behind the point, plain values only. */
  row?: Record<string, unknown>;
}

/** What a person selected in the drawn page, as the frame reports it (a "select" message). */
export interface FrameSelection {
  /** Number of the element in the page. */
  node: number;
  block: string;
  tag: string;
  /** What it shows on screen. */
  text: string;
  /** The loop rows it was drawn with, outermost first. */
  rows: (Record<string, unknown> | undefined)[];
  /** Data sources it reads. */
  sources: string[];
  attributes: Record<string, string>;
  /** A data point inside a component: a table cell, a bar, a day of a line. */
  point?: { label?: string; column?: string; row?: Record<string, unknown> };
  /** The block and the elements between it and the selection, to widen it. */
  path: { node: number; tag: string; current: boolean }[];
}

/** A file of the frame, by its address and version (its hash). */
export interface FrameFile {
  src: string;
  v: string;
}

/** A plain value of a row, the only kind a change of data carries. */
export type PlainCell = string | number | boolean | null;

/**
 * An edit made by touching the page in edit mode, as the frame sends it. The page checks it again (the frame runs
 * page code) and makes it a TouchEdit (src/shared/api/dashboards.ts).
 */
export type FrameEdit =
  | { op: 'text'; node: number; text: string }
  | { op: 'move'; block: string | null; target: string | null; place: 'before' | 'after' }
  | { op: 'width'; block: string; width: string }
  | { op: 'duplicate' | 'remove'; block: string };

/**
 * Every message the frame sends its page, as the frame writes it. The page takes none as is: the frame runs code
 * the assistant or a person wrote, so each field is checked where it is read.
 */
export type FromFrameMessage =
  /** Started: it may be sent a page to draw. */
  | { type: 'ready' }
  /** Its scripts, style and eager fonts, as text, so the frame's policy allows them by hash. */
  | { type: 'scripts-needed'; scripts: FrameFile[]; style?: FrameFile | null; fonts?: string[] }
  /** A data file a component draws with (a map's geography), answered by its id. */
  | { type: 'file-needed'; id: number; src: string; v: string }
  | { type: 'height'; height: number }
  /** The page is drawn, components that wait for data files included. */
  | { type: 'rendered' }
  /** The page could not be drawn. */
  | { type: 'error'; message: string }
  /** A detail list, opened by a click on a drillable element. */
  | { type: 'drill'; name: string; inputs: Record<string, string>; title?: string }
  /** Set the page's filters (by filter name) and, with a tab, open it. */
  | { type: 'filter'; values: Record<string, string>; tab?: string }
  | { type: 'open-link'; url: string }
  /** A data source to download: whole, or as a component shows it. */
  | { type: 'download'; source: string; view?: { columns: string[]; headers: string[]; rows: unknown[][] } }
  | { type: 'select'; selection: FrameSelection }
  | { type: 'select-cleared' }
  /** The person left selection mode from inside the frame (Esc). */
  | { type: 'select-mode'; on: false }
  /** An app shortcut pressed with the focus in the frame. */
  | { type: 'shortcut'; key: 'k' | 'b' | 'j' }
  /** A marked block was drawn this far from the frame's top. */
  | { type: 'focus'; top: number }
  /** An edit made by touching the page, on the version it had drawn. */
  | { type: 'edit'; edit: FrameEdit; rev?: number }
  /** A block picked by tapping it (null: none). */
  | { type: 'edit-pick'; block: string | null }
  | { type: 'edit-key'; key: 'undo' | 'redo' }
  /** A change of data the page lets the person make, answered by a data-edit-done with its id. */
  | { type: 'data-edit'; id: number; name: string; key: Record<string, PlainCell>; values: Record<string, PlainCell> }
  /** The picture asked for, or why there is none. */
  | { type: 'snapshot'; url: string }
  | { type: 'snapshot'; error: string }
  | { type: 'click'; click: FrameClick };
export type FromFrameType = FromFrameMessage['type'];

/** Every message the page sends its frame. */
export type ToFrameMessage =
  /** The scripts asked for, as text, in the order asked; with the style sheet and fonts when those were asked too. */
  | { type: 'scripts'; texts: string[]; css?: string; fonts?: ArrayBuffer[] }
  | { type: 'file'; id: number; text: string }
  | { type: 'file'; id: number; error: string }
  | RenderMessage
  | { type: 'data-edit-done'; id: number; ok: boolean; error?: string }
  | { type: 'select-mode'; on: boolean }
  | { type: 'edit-mode'; on: boolean }
  /** Blocks other people edit now, with their names. */
  | { type: 'presence'; others: { block: string; name: string }[] }
  | { type: 'edit-pick'; block: string }
  | { type: 'select-clear' }
  /** Draw the page as a picture. */
  | { type: 'snapshot' }
  /** Widen or narrow the selection to this step of its path. */
  | { type: 'select-path'; depth: number };
export type ToFrameType = ToFrameMessage['type'];

/** Each name once, so the lists below cannot miss a message or name one that is not. */
const named = <T extends string>(names: Record<T, true>): readonly T[] => Object.keys(names) as T[];

/** Messages the frame sends to its page. */
export const FROM_FRAME = /* @__PURE__ */ named<FromFrameType>({
  ready: true,
  'scripts-needed': true,
  'file-needed': true,
  height: true,
  rendered: true,
  error: true,
  drill: true,
  filter: true,
  'open-link': true,
  download: true,
  select: true,
  'select-cleared': true,
  'select-mode': true,
  shortcut: true,
  focus: true,
  edit: true,
  'edit-pick': true,
  'edit-key': true,
  'data-edit': true,
  snapshot: true,
  click: true,
});

/** Messages the page sends to its frame. */
export const TO_FRAME = /* @__PURE__ */ named<ToFrameType>({
  scripts: true,
  file: true,
  render: true,
  'data-edit-done': true,
  'select-mode': true,
  'edit-mode': true,
  presence: true,
  'edit-pick': true,
  'select-clear': true,
  snapshot: true,
  'select-path': true,
});

/** The tallest a frame grows (px): past it, its page scrolls inside. */
export const FRAME_MAX_HEIGHT = 30_000;

/**
 * A message from the frame, when its type is one of the protocol's: its name, typed, and its fields still to be
 * checked (the frame runs page code); null for anything else.
 */
export function frameMessage(value: unknown): { type: FromFrameType; fields: Record<string, unknown> } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = value as Record<string, unknown>;
  const type = fields['type'];
  return typeof type === 'string' && (FROM_FRAME as readonly string[]).includes(type) ? { type: type as FromFrameType, fields } : null;
}
