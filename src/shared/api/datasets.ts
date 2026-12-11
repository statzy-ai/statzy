/** Datasets as the API gives them, beyond their query: what the daily check of their columns found. */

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
