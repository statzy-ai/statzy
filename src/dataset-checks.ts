import { principalFor } from './auth.js';
import { pluginKind } from './connectors/kinds.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { log } from './log.js';
import { notify } from './notifications.js';
import { channelEvent } from './channel-queue.js';
import { CHECK_KINDS, MAX_CHECKS, type CheckResult, type CheckRule, type ChecksStatus, type DatasetChecks } from './shared/api/datasets.js';
import type { SqlDialect } from './sql-guard.js';
import { dialectOf, Workspace, type Services } from './workspace.js';

/**
 * What a dataset's rows must hold (DATA-9): a few rules (its number of rows, a column with no missing value or no
 * value twice, a column's numbers between bounds), checked on the dataset's whole result with one aggregate query,
 * never on a sample. Checked once a day as whoever set them, and when someone asks. A rule that turns false is told
 * once to whoever set them, and shows on the Data page, the dataset's page and to the assistant. A connection that
 * charges for every query is checked only when a person asks.
 */

export type { CheckRule, CheckResult, ChecksStatus, DatasetChecks } from './shared/api/datasets.js';

/** How often the rules are checked again. */
export const CHECKS_EVERY_MS = 24 * 60 * 60_000;
const BATCH = 5;

interface Stored {
  set_by: string;
  rules: CheckRule[];
}

const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NUMBER_TYPE = /int|float|double|decimal|numeric|real|number|money/i;

function bound(value: unknown, what: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new UserError(`The ${what} value of a check is a number.`, 'invalid', 'dataset.check_value', { p1: what });
  }
  return value;
}

/** The rules as a person gave them, checked against the dataset's columns: at most ten, each whole. */
export function checkRules(value: unknown, columns: readonly { name: string; type?: string }[]): CheckRule[] {
  if (!Array.isArray(value)) throw new UserError('Give the checks as a list.', 'invalid', 'dataset.check_list');
  if (value.length > MAX_CHECKS) throw new UserError(`A dataset has at most ${MAX_CHECKS} checks.`, 'invalid', 'dataset.checks_many', { p1: MAX_CHECKS });
  return value.map((raw: unknown): CheckRule => {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const kind = r['kind'];
    if (!(CHECK_KINDS as readonly unknown[]).includes(kind)) {
      throw new UserError(`A check is one of: ${CHECK_KINDS.join(', ')}.`, 'invalid', 'dataset.check_kind', { p1: CHECK_KINDS.join(', ') });
    }
    const k = kind as CheckRule['kind'];
    const min = bound(r['min'], 'lowest');
    const max = bound(r['max'], 'highest');
    if (k === 'rows' || k === 'range') {
      if (min === null && max === null) throw new UserError('Give the lowest value, the highest or both.', 'invalid', 'dataset.check_bounds');
      if (min !== null && max !== null && min > max) throw new UserError('The lowest value is above the highest.', 'invalid', 'dataset.check_order');
    }
    if (k === 'rows') {
      if ((min !== null && (min < 0 || !Number.isInteger(min))) || (max !== null && (max < 0 || !Number.isInteger(max)))) {
        throw new UserError('A number of rows is a whole number, 0 or more.', 'invalid', 'dataset.check_rows');
      }
      return { kind: k, ...(min !== null ? { min } : {}), ...(max !== null ? { max } : {}) };
    }
    const column = typeof r['column'] === 'string' ? r['column'] : '';
    const found = columns.find((c) => c.name === column);
    if (!found) {
      throw new UserError(`The dataset has no column "${column}". Columns: ${columns.map((c) => c.name).join(', ')}.`, 'invalid', 'dataset.no_column', { p1: column });
    }
    // Written into the check's query: a plain name only, quoted as the database writes names.
    if (!PLAIN.test(column)) throw new UserError(`"${column}" cannot be checked: its name is not a plain one.`, 'invalid', 'dataset.check_column', { p1: column });
    if (k === 'range') {
      if (found.type && !NUMBER_TYPE.test(found.type)) {
        throw new UserError(`"${column}" is ${found.type}: a range is checked on a column of numbers.`, 'invalid', 'dataset.check_number', { p1: column, p2: found.type });
      }
      return { kind: k, column, ...(min !== null ? { min } : {}), ...(max !== null ? { max } : {}) };
    }
    return { kind: k, column };
  });
}

/**
 * The one query that checks every rule: the dataset's rows counted, and each rule's column read with them. keys names
 * its values in order: they are read by position, since some databases change the case of names (Snowflake).
 */
export function checksQuery(dataset: string, rules: readonly CheckRule[], dialect: SqlDialect): { sql: string; keys: string[] } {
  const quote = (c: string) => (dialect === 'mysql' || dialect === 'bigquery' ? `\`${c}\`` : `"${c}"`);
  const parts: [string, string][] = [['pt_rows', 'count(*)']];
  rules.forEach((rule, i) => {
    if (!rule.column) return;
    const c = `q.${quote(rule.column)}`;
    if (rule.kind === 'not_null') parts.push([`pt_n${i}`, `count(${c})`]);
    else if (rule.kind === 'unique') parts.push([`pt_n${i}`, `count(${c})`], [`pt_d${i}`, `count(DISTINCT ${c})`]);
    else if (rule.kind === 'range') parts.push([`pt_lo${i}`, `min(${c})`], [`pt_hi${i}`, `max(${c})`]);
  });
  return { sql: `SELECT ${parts.map(([key, expr]) => `${expr} AS ${key}`).join(', ')} FROM {{dataset:${dataset}}} AS q`, keys: parts.map(([key]) => key) };
}

const numberOf = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** What each rule found in the query's one row, by its columns' names. */
export function evaluate(rules: readonly CheckRule[], row: Record<string, unknown>): CheckResult[] {
  const rows = numberOf(row['pt_rows']) ?? 0;
  const within = (n: number, rule: CheckRule) => (rule.min === undefined || rule.min === null || n >= rule.min) && (rule.max === undefined || rule.max === null || n <= rule.max);
  return rules.map((rule, i) => {
    if (rule.kind === 'rows') return { passed: within(rows, rule), count: rows };
    if (rule.kind === 'not_null') {
      const missing = rows - (numberOf(row[`pt_n${i}`]) ?? 0);
      return { passed: missing === 0, count: missing };
    }
    if (rule.kind === 'unique') {
      const repeated = (numberOf(row[`pt_n${i}`]) ?? 0) - (numberOf(row[`pt_d${i}`]) ?? 0);
      return { passed: repeated === 0, count: repeated };
    }
    const low = numberOf(row[`pt_lo${i}`]);
    const high = numberOf(row[`pt_hi${i}`]);
    // No value at all is none out of bounds.
    const passed = (low === null || within(low, rule)) && (high === null || within(high, rule));
    return { passed, low, high };
  });
}

/** Writes what a check found, for the dataset. */
async function record(db: Db, datasetId: string, found: { status: ChecksStatus; results?: CheckResult[]; detail?: string | null }) {
  await db.query(
    `INSERT INTO dataset_check_results (dataset_id, checked_at, status, results, detail) VALUES ($1, now(), $2, $3, $4)
     ON CONFLICT (dataset_id) DO UPDATE SET checked_at = now(), status = EXCLUDED.status, results = EXCLUDED.results, detail = EXCLUDED.detail`,
    [datasetId, found.status, JSON.stringify(found.results ?? []), found.detail?.slice(0, 1000) ?? null],
  );
}

/** A dataset's rules and what their last check found; null when it has none. */
export async function checksView(db: Db, datasetId: string): Promise<DatasetChecks | null> {
  const [row] = await db.query<{ checks: Stored | null; status: ChecksStatus | null; results: CheckResult[] | null; checked_at: string | Date | null; detail: string | null }>(
    `SELECT d.checks, r.status, r.results, r.checked_at, r.detail FROM datasets d LEFT JOIN dataset_check_results r ON r.dataset_id = d.id WHERE d.id = $1`,
    [datasetId],
  );
  if (!row?.checks) return null;
  const settled = row.status && row.status !== 'checking';
  return {
    rules: row.checks.rules,
    status: settled ? row.status : null,
    checked_at: settled && row.checked_at ? new Date(row.checked_at).toISOString() : null,
    results: settled ? (row.results ?? []) : [],
    detail: settled ? row.detail : null,
  };
}

interface Target {
  id: string;
  checks: Stored | null;
  columns: { name: string; type?: string }[];
  connection: string;
  kind: string;
}

async function target(ws: Workspace, db: Db, name: string): Promise<Target> {
  const [d] = await db.query<Target>(
    'SELECT d.id, d.checks, d.columns, c.name AS connection, c.kind FROM datasets d JOIN connections c ON c.id = d.connection_id WHERE d.team_id = $1 AND d.name = $2',
    [ws.who.teamId, name],
  );
  if (!d) throw new UserError(`There is no dataset "${name}" in this team.`, 'not_found', 'dataset.not_found', { p1: name });
  return d;
}

/**
 * Checks a dataset's rules now, as `ws`'s person, and records what they found. asked: a person asked (Check now), so
 * a connection that charges for every query is read too, and the person is not told of what they see.
 */
export async function runChecks(db: Db, ws: Workspace, name: string, signal?: AbortSignal, options: { asked?: boolean } = {}): Promise<DatasetChecks> {
  const d = await target(ws, db, name);
  if (!d.checks) throw new UserError(`"${name}" has no checks: add one first.`, 'invalid', 'dataset.no_checks', { p1: name });
  const [was] = await db.query<{ status: ChecksStatus }>('SELECT status FROM dataset_check_results WHERE dataset_id = $1', [d.id]);
  if (!options.asked && pluginKind(d.kind)?.billed) {
    await record(db, d.id, { status: 'billed' });
    return (await checksView(db, d.id))!;
  }
  let found: { status: ChecksStatus; results?: CheckResult[]; detail?: string | null };
  try {
    const query = checksQuery(name, d.checks.rules, dialectOf(d.kind));
    const out = await ws.runQuery({ connection: d.connection, sql: query.sql, max_rows: 1 }, signal, 'health');
    const values = out.rows[0] ?? [];
    const row = Object.fromEntries(query.keys.map((key, i) => [key, values[i]]));
    const results = evaluate(d.checks.rules, row);
    found = { status: results.every((r) => r.passed) ? 'ok' : 'failed', results };
  } catch (err) {
    if (signal?.aborted) throw err;
    found = { status: 'error', detail: err instanceof Error ? err.message : String(err) };
  }
  await record(db, d.id, found);
  // Told once when a rule turns false: to whoever set the rules, unless they are the one looking now, and to the
  // team's channels that hear of it.
  if (found.status === 'failed' && was?.status !== 'failed') {
    const failed = String(found.results!.filter((r) => !r.passed).length);
    const href = `/data/dataset/${encodeURIComponent(name)}`;
    if (!(options.asked && ws.who.userId === d.checks.set_by)) {
      await notify(db, { userIds: [d.checks.set_by], teamId: ws.who.teamId, kind: 'dataset.checks_failed', subject: { href, dataset: name, failed } }).catch((err: unknown) =>
        log.error('dataset-checks', 'Could not tell of a failed check', err),
      );
    }
    await channelEvent(db, { teamId: ws.who.teamId, event: 'dataset.checks_failed', href, subject: { dataset: name, failed } });
  }
  return (await checksView(db, d.id))!;
}

/** Sets a dataset's rules (null takes them away), then checks them at once. Editors and leads. */
export async function setChecks(db: Db, ws: Workspace, name: string, rules: unknown, signal?: AbortSignal): Promise<{ name: string; checks: DatasetChecks | null }> {
  if (ws.who.role === 'viewer') {
    throw new UserError('Your role in this team is viewer: you can read datasets but not change them. Ask your team lead for the editor role.', 'forbidden', 'dataset.viewer');
  }
  const d = await target(ws, db, name);
  if (rules === null || (Array.isArray(rules) && rules.length === 0)) {
    await db.query('UPDATE datasets SET checks = NULL WHERE id = $1', [d.id]);
    await db.query('DELETE FROM dataset_check_results WHERE dataset_id = $1', [d.id]);
    return { name, checks: null };
  }
  const stored: Stored = { set_by: ws.who.userId, rules: checkRules(rules, d.columns) };
  await db.query('UPDATE datasets SET checks = $2 WHERE id = $1', [d.id, JSON.stringify(stored)]);
  return { name, checks: await runChecks(db, ws, name, signal, { asked: true }) };
}

/** Checks the datasets whose day came: each claimed first, so two server processes never check the same one. */
export async function runDueChecks(services: Services, now = new Date()): Promise<number> {
  const { db } = services;
  const before = new Date(now.getTime() - CHECKS_EVERY_MS);
  const due = await db.query<{ id: string; name: string; team_id: string; checks: Stored }>(
    `SELECT d.id, d.name, d.team_id, d.checks FROM datasets d LEFT JOIN dataset_check_results r ON r.dataset_id = d.id
      WHERE d.checks IS NOT NULL AND (r.checked_at IS NULL OR r.checked_at <= $1)
      ORDER BY r.checked_at NULLS FIRST LIMIT ${BATCH}`,
    [before],
  );
  let checked = 0;
  for (const d of due) {
    // Claimed by moving when it was checked; its status stays, so a rule turning false is told once.
    const claimed = await db.query(
      `INSERT INTO dataset_check_results (dataset_id, checked_at, status) VALUES ($1, now(), 'checking')
       ON CONFLICT (dataset_id) DO UPDATE SET checked_at = now() WHERE dataset_check_results.checked_at <= $2 RETURNING dataset_id`,
      [d.id, before],
    );
    if (!claimed.length) continue;
    const who = await principalFor(db, d.checks.set_by, d.team_id);
    if (!who) {
      await record(db, d.id, { status: 'error', detail: 'Whoever set these checks is no longer in the team: set them again.' });
      continue;
    }
    await runChecks(db, new Workspace(services, who, { lane: 'background' }), d.name).catch((err: unknown) => {
      log.error('dataset-checks', 'A dataset check failed', err, { dataset: d.id });
    });
    checked += 1;
  }
  return checked;
}

/** Looks for datasets to check every few minutes. The timer never keeps the process alive. */
export function startDatasetChecks(services: Services, everyMs = 10 * 60_000): NodeJS.Timeout {
  let running = false;
  const once = async () => {
    if (running) return;
    running = true;
    try {
      await runDueChecks(services);
    } catch (err) {
      log.error('dataset-checks', 'The dataset checks failed', err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void once(), everyMs);
  timer.unref();
  return timer;
}
