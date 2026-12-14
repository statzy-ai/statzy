/** Datasets written and fixed by hand: one in full, a query tried, a dataset saved. */

import type { CheckRule, ChecksSet, ColumnNotes, DatasetChecks, DatasetDetail, Freshness, FreshnessSet, QueryPreview, SavedDataset, SchemaCheck } from '../../../src/shared/api/datasets';
import type { ParamDeclaration } from '../../../src/shared/params';
export type {
  CheckKind,
  CheckResult,
  CheckRule,
  ChecksSet,
  ChecksStatus,
  ColumnNotes,
  DatasetChecks,
  DatasetDetail,
  Freshness,
  FreshnessSet,
  QueryPreview,
  SavedDataset,
  SchemaCheck,
  SchemaStatus,
} from '../../../src/shared/api/datasets';
export { CHECK_KINDS, MAX_CHECKS } from '../../../src/shared/api/datasets';
import { enc, request } from './client';

export const datasets = {
  get: (name: string) => request<DatasetDetail>('GET', `/api/datasets/${enc(name)}`),
  /** Tries a query with the parameters' values: its first rows, at most 200. */
  preview: (input: { connection?: string; sql: string; params?: Record<string, unknown>; max_rows?: number }) =>
    request<QueryPreview>('POST', '/api/datasets/preview', input),
  /** Saves a dataset: the query runs once to check it; a changed query is a new version. */
  save: (name: string, input: { description: string; connection?: string; sql: string; parameters: ParamDeclaration[]; create?: boolean }) =>
    request<SavedDataset>('PUT', `/api/datasets/${enc(name)}`, input),
  /** How fresh its data must be; null stops checking. The answer is the first check's finding. */
  freshness: (name: string, freshness: { column: string; within_hours: number } | null) =>
    request<FreshnessSet>('PUT', `/api/datasets/${enc(name)}/freshness`, { freshness }),
  checkFreshness: (name: string) => request<{ freshness: Freshness }>('POST', `/api/datasets/${enc(name)}/freshness/check`),
  /** Checks its columns now, as the daily check does (also on a connection that charges for queries). */
  checkSchema: (name: string) => request<{ schema: SchemaCheck }>('POST', `/api/datasets/${enc(name)}/schema/check`),
  /** What its rows must hold (none, or null, takes the rules away). The answer is the first check's finding. */
  setChecks: (name: string, checks: CheckRule[] | null) => request<ChecksSet>('PUT', `/api/datasets/${enc(name)}/checks`, { checks }),
  /** Checks its rules now, as the daily check does (also on a connection that charges for queries). */
  runChecks: (name: string) => request<{ checks: DatasetChecks }>('POST', `/api/datasets/${enc(name)}/checks/run`),
  /** What its columns mean: notes written or accepted (null takes one away), and suggestions dismissed. */
  notes: (name: string, input: { notes: Record<string, string | null>; dismiss?: string[] }) =>
    request<ColumnNotes>('PUT', `/api/datasets/${enc(name)}/notes`, input),
};
