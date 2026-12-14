/**
 * The HTTP API's contract (see access.ts): datasets written and fixed by hand, one in full, a query tried, a
 * dataset saved, and what the daily checks of their freshness, columns and rows found.
 */

import type { ParamDeclaration } from '../params.js';

/**
 * ok: the columns it was saved with; changed: some are gone or have another type; failed: it no longer runs;
 * billed: its connection charges for every query, so the daily check leaves it out; unused: nothing reads it.
 */
export type SchemaStatus = 'ok' | 'changed' | 'failed' | 'billed' | 'unused' | 'checking';

/** What the last check of a dataset's columns found, against the ones saved with it. */
export interface SchemaCheck {
  status: SchemaStatus;
  checked_at: string | null;
  /** Columns saved with it that it no longer gives. */
  missing: string[];
  /** Columns whose type is another now. */
  changed: { name: string; was: string; now: string }[];
  /** Columns it gives now that it was not saved with. */
  added: { name: string; type: string }[];
  /** Why it failed: the database's words. */
  detail: string | null;
}

/**
 * What a dataset's rows must hold, checked on its whole result once a day and when asked: rows, its number of rows
 * between bounds; not_null, a column with no missing value; unique, a column with no value twice; range, a column's
 * numbers between bounds.
 */
export const CHECK_KINDS = ['rows', 'not_null', 'unique', 'range'] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

/** At most this many rules on a dataset. */
export const MAX_CHECKS = 10;

/** One rule. rows and range need min, max or both; the others a column. */
export interface CheckRule {
  kind: CheckKind;
  column?: string;
  min?: number | null;
  max?: number | null;
}

/** What one rule found: the rows, the missing values or the repeated ones (count), or the lowest and highest numbers. */
export interface CheckResult {
  passed: boolean;
  count?: number;
  low?: number | null;
  high?: number | null;
}

/** ok: every rule holds; failed: some do not; error: the check could not run; billed: left to a person, its connection charging for every query. */
export type ChecksStatus = 'ok' | 'failed' | 'error' | 'billed' | 'checking';

/** A dataset's rules and what their last check found, one result per rule in the same order. */
export interface DatasetChecks {
  rules: CheckRule[];
  status: ChecksStatus | null;
  checked_at: string | null;
  results: CheckResult[];
  /** Why it could not run: the database's words. */
  detail: string | null;
}

/** One dataset in full, with the dashboards that read it. */
export interface DatasetDetail {
  name: string;
  certified: boolean;
  certified_by?: string | null;
  certified_at?: string;
  description: string;
  connection: string;
  parameters: ParamDeclaration[];
  /** Each output column, with what it means when someone wrote or accepted it. */
  columns: { name: string; type: string; note?: string }[];
  /** Notes the assistant suggested that nobody accepted yet, by column. */
  suggested_notes?: Record<string, string>;
  /** How fresh its data should be, and what the last check found. */
  freshness?: Freshness;
  /** Whether it still gives the columns it was saved with: the daily check's finding, once there is one. */
  schema?: SchemaCheck;
  /** What its rows must hold, and what the last check found. */
  checks?: DatasetChecks;
  sql: string;
  built_on?: string[];
  /** The tables its query reads (without their schema). */
  tables?: string[];
  version: number;
  updated_at: string;
  used_by: { name: string; title: string }[];
  /** An editor or a lead: may try and change its query. */
  can_edit: boolean;
}

/** How fresh a dataset's data must be (the column that dates its rows, within hours), and the last check's finding. */
export interface Freshness {
  column: string;
  within_hours: number;
  status: 'ok' | 'late' | 'empty' | 'failed' | 'checking' | null;
  newest: string | null;
  rows: number | null;
  checked_at: string | null;
  detail: string | null;
}

/** The first rows of a query tried, and how long it took. */
export interface QueryPreview {
  columns: { name: string; type: string }[];
  rows: unknown[][];
  row_count: number;
  truncated: boolean;
  elapsed_ms: number;
  note?: string;
}

/** What saving a dataset did: created or updated, its version, and what to tell the person. */
export interface SavedDataset {
  name: string;
  status: 'created' | 'updated';
  version: number;
  certified: boolean;
  built_on?: string[];
  note?: string;
  connection: string;
  columns: { name: string; type: string }[];
  preview_rows: unknown[][];
}

/** How fresh a dataset's data must be, as set (null: not checked), with the first check's finding. */
export interface FreshnessSet {
  name: string;
  freshness: Freshness | null;
}

/** What a dataset's rows must hold, as set (null: no rules), with the first check's finding. */
export interface ChecksSet {
  name: string;
  checks: DatasetChecks | null;
}

/** What a dataset's columns mean: the notes kept, and the assistant's suggestions nobody accepted or dismissed yet. */
export interface ColumnNotes {
  name: string;
  column_notes: Record<string, string>;
  suggested_notes: Record<string, string>;
}
