import { mkdirSync } from 'node:fs';
import { log } from './log.js';
import { metrics } from './metrics.js';
import { join } from 'node:path';
import { migrate, type LoadedMigration } from './migrations.js';
import type { PGliteInterface } from '@electric-sql/pglite';
import type { PoolClient } from 'pg';

/** The small slice of PostgreSQL the platform needs. Backed by `pg` or by PGlite. */
export interface Db {
  /**
   * postgres: a PostgreSQL server, which several server processes can share.
   * pglite: the embedded database, which only one process can open.
   */
  readonly kind: 'postgres' | 'pglite';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs one or more statements without parameters. */
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** PostgreSQL refused a row because one with the same key exists (SQLSTATE 23505): two requests at the same moment. */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === '23505';
}

/** The one row a statement returns: an error when it returns none, for a row the code knows is there. */
export async function one<T>(db: Db, sql: string, params?: unknown[]): Promise<T> {
  const [row] = await db.query<T>(sql, params);
  if (row === undefined) throw new Error(`A statement returned no row: ${statementStart(sql)}`);
  return row;
}

/** The first row a statement returns, or undefined when it returns none. */
export async function maybeOne<T>(db: Db, sql: string, params?: unknown[]): Promise<T | undefined> {
  return (await db.query<T>(sql, params))[0];
}

/** A number a statement counts: the first column of its first row, as a number (0 without a row or a value). */
export async function count(db: Db, sql: string, params?: unknown[]): Promise<number> {
  const [row] = await db.query<Record<string, unknown>>(sql, params);
  const value = row ? Object.values(row)[0] : undefined;
  return value === null || value === undefined ? 0 : Number(value);
}

/** A statement of the platform's own slower than this is logged: its start, never its values. */
export const SLOW_STATEMENT_MS = 500;

/** The start of a statement, on one line, for the log: the values travel apart, as parameters, and are never written. */
function statementStart(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** What a statement does, from a short fixed list, for the metrics. */
function statementKind(sql: string): string {
  const word = /^\s*(\w+)/.exec(sql)?.[1]?.toLowerCase() ?? '';
  return ['select', 'insert', 'update', 'delete', 'with'].includes(word) ? word : 'other';
}

/**
 * Runs a statement of the platform's own and times it: counted in the metrics, and logged when slow. `run` says how
 * long it waited for a connection, when it had to: the log gives that wait apart, so a slow database and a pool
 * with no connection free tell themselves apart.
 */
async function timed<T>(sql: string, run: (waited: (ms: number) => void) => Promise<T>): Promise<T> {
  const started = performance.now();
  let waited = 0;
  try {
    return await run((ms) => {
      waited = ms;
    });
  } finally {
    const ms = performance.now() - started;
    metrics.dbSeconds.observe({ statement: statementKind(sql) }, (ms - waited) / 1000);
    if (ms >= SLOW_STATEMENT_MS) {
      log.warn('db', 'A statement of the platform took long', { ms: Math.round(ms), ...(waited >= 1 ? { waited_ms: Math.round(waited) } : {}), statement: statementStart(sql) });
    }
  }
}

/** Rows one statement of a sweep deletes at most: the first sweep after a long wait never holds one huge delete. */
export const DELETE_BATCH = 5_000;

/**
 * Deletes the rows that `rows` selects (a query of the rows' ctid of `table`, without LIMIT), a batch at a time,
 * and says how many: one number per batch comes back, never one row per record deleted.
 */
export async function deleteInBatches(db: Db, table: string, rows: string, batch = DELETE_BATCH): Promise<number> {
  let total = 0;
  for (;;) {
    const [done] = await db.query<{ n: number }>(`WITH d AS (DELETE FROM ${table} WHERE ctid = ANY(ARRAY(${rows} LIMIT ${batch})) RETURNING 1) SELECT count(*)::int AS n FROM d`);
    const n = done?.n ?? 0;
    total += n;
    if (n < batch) return total;
  }
}

export interface DbOptions {
  /** postgres:// URL. When absent, an embedded PostgreSQL (PGlite) is used. */
  url?: string;
  /** Folder for the embedded database. `memory` keeps it in memory (tests). */
  dataDir?: string;
  /** The migrations to apply; every one by default. Tests of a migration stop before it. */
  migrations?: LoadedMigration[];
  /** false opens the database as it is, without migrating it: a restore looks at it before it writes. */
  migrate?: boolean;
  /** PostgreSQL only: connections kept at most (DATABASE_POOL_SIZE), 10 by default. */
  poolSize?: number;
  /** PostgreSQL only: how long a statement may run, in milliseconds (DATABASE_STATEMENT_TIMEOUT); left out, no limit. */
  statementTimeoutMs?: number | null;
}

export async function openDb(options: DbOptions): Promise<Db> {
  const db = options.url ? await openPg(options.url, options) : await openPglite(options.dataDir ?? 'memory');
  if (options.migrate === false) return db;
  try {
    await migrate(db, options.migrations);
  } catch (e) {
    await db.close();
    throw e;
  }
  return db;
}

async function openPg(url: string, options: Pick<DbOptions, 'poolSize' | 'statementTimeoutMs'> = {}): Promise<Db> {
  const { default: pg } = await import('pg');
  // A request waits at most this long for a free connection instead of forever.
  const size = options.poolSize ?? 10;
  const pool = new pg.Pool({
    connectionString: url,
    max: size,
    connectionTimeoutMillis: 10_000,
    ...(options.statementTimeoutMs ? { statement_timeout: options.statementTimeoutMs } : {}),
  });
  // A connection that breaks while idle (the database restarted, a firewall dropped it)
  // is reported here and replaced; without a listener the process would exit.
  pool.on('error', (err) => log.error('db', 'A pooled connection was lost', err));

  /**
   * A connection of the pool, and how long the wait for it took. When none comes in time, the pool's state at that
   * moment is logged: every connection busy (open = size, idle 0) means statements that did not end; fewer open
   * means new connections that did not open ("Connection terminated due to connection timeout").
   */
  const checkout = async (): Promise<{ conn: PoolClient; waited: number }> => {
    const started = performance.now();
    try {
      const conn = await pool.connect();
      const waited = performance.now() - started;
      metrics.dbWaitSeconds.observe({}, waited / 1000);
      return { conn, waited };
    } catch (err) {
      log.warn('db', 'No connection to the database in time', {
        waited_ms: Math.round(performance.now() - started),
        open: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
        size,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  };

  /**
   * One statement on a connection of the pool, as `pool.query` runs it: the connection goes back afterwards, unless
   * the statement failed or the connection broke, when it is closed instead. The pool stops listening to a connection
   * while it is out, so its errors are caught here.
   */
  const onPool = <T>(sql: string, run: (conn: PoolClient) => Promise<T>): Promise<T> =>
    timed(sql, async (waited) => {
      const { conn, waited: ms } = await checkout();
      waited(ms);
      let failed: Error | undefined;
      const onError = (err: Error) => {
        failed = err;
      };
      conn.on('error', onError);
      try {
        return await run(conn);
      } catch (err) {
        failed ??= err instanceof Error ? err : new Error(String(err));
        throw err;
      } finally {
        conn.off('error', onError);
        conn.release(failed);
      }
    });

  type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };
  const wrap = (client: Client | null, inTx: boolean): Db => ({
    kind: 'postgres',
    async query<T>(sql: string, params?: unknown[]) {
      const result = client ? await timed(sql, () => client.query(sql, params)) : await onPool(sql, (conn) => conn.query(sql, params));
      return result.rows as T[];
    },
    async exec(sql: string) {
      if (client) await timed(sql, () => client.query(sql));
      else await onPool(sql, (conn) => conn.query(sql));
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      if (inTx) throw new Error('Nested transactions are not supported');
      const { conn } = await checkout();
      // The pool stops listening to a client while it is checked out: a connection
      // lost in the middle of a transaction must not become an unhandled error.
      let broken: Error | undefined;
      const onError = (err: Error) => {
        broken = err;
        log.error('db', 'A connection was lost during a transaction', err);
      };
      conn.on('error', onError);
      try {
        await conn.query('BEGIN');
        const result = await fn(wrap(conn, true));
        await conn.query('COMMIT');
        return result;
      } catch (err) {
        await conn.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        conn.off('error', onError);
        // A broken connection is closed instead of going back to the pool.
        conn.release(broken);
      }
    },
    async close() {
      if (!inTx) await pool.end();
    },
  });
  return wrap(null, false);
}

async function openPglite(dataDir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  let pg: InstanceType<typeof PGlite>;
  if (dataDir === 'memory') {
    pg = new PGlite();
  } else {
    const dir = join(dataDir, 'pg');
    mkdirSync(dir, { recursive: true });
    pg = new PGlite(dir);
  }
  await pg.waitReady;
  return pgliteDb(pg);
}

/** The embedded database PGlite as the platform's Db (tests clone one already migrated). */
export function pgliteDb(pg: PGliteInterface): Db {
  type Runner = {
    query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
    exec: (sql: string) => Promise<unknown>;
  };
  const wrap = (runner: Runner, inTx: boolean): Db => ({
    kind: 'pglite',
    async query<T>(sql: string, params?: unknown[]) {
      return (await timed(sql, () => runner.query(sql, params))).rows as T[];
    },
    async exec(sql: string) {
      await timed(sql, () => runner.exec(sql));
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      if (inTx) throw new Error('Nested transactions are not supported');
      return pg.transaction((tx) => fn(wrap(tx, true)));
    },
    async close() {
      if (!inTx) await pg.close();
    },
  });
  return wrap(pg, false);
}
