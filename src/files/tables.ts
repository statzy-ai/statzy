import { randomUUID } from 'node:crypto';
import type { DuckDBConnection } from '@duckdb/node-api';
import { STAGING_PREFIX, type FileStore } from '../connectors/files.js';
import { quoteName } from '../connectors/sql-values.js';
import type { Db } from '../db.js';

/**
 * Writing the tables of a team's files (its DuckDB database). An import, an
 * extract's run and a change made from a dashboard each shape their rows their
 * own way; the steps they share are here, so every table is listed the same way
 * and every write empties the cached results of the queries that read it.
 */

/** A name as DuckDB reads it, quoted. */
export const quote = (name: string): string => quoteName(name, 'duckdb');
/** A text as a DuckDB literal. */
export const literal = (text: string): string => `'${text.replace(/'/g, "''")}'`;

export interface TableColumn {
  name: string;
  type: string;
}

/** The columns of a table, in order, as DuckDB has them; none when there is no such table. */
export async function tableColumns(conn: DuckDBConnection, table: string): Promise<TableColumn[]> {
  const r = await conn.runAndReadAll("SELECT column_name, data_type FROM duckdb_columns() WHERE schema_name = 'main' AND table_name = $1 ORDER BY column_index", [table]);
  return (r.getRowsJson() as [string, string][]).map(([name, type]) => ({ name, type }));
}

/**
 * Rows written into a staging table of these columns (each value as text, empty as null, which DuckDB makes its
 * column's type), for use to move where they go; the staging table is dropped afterwards, whatever happened. Its
 * name starts as an import in progress does, so the file store clears any one a crash left.
 */
export async function withStaging<T>(conn: DuckDBConnection, columns: TableColumn[], rows: Iterable<(string | null)[]>, use: (staging: string) => Promise<T>): Promise<T> {
  const staging = `${STAGING_PREFIX}${randomUUID().replace(/-/g, '')}`;
  await conn.run(`CREATE TABLE ${quote(staging)} (${columns.map((c) => `${quote(c.name)} ${c.type}`).join(', ')})`);
  try {
    const appender = await conn.createAppender(staging);
    try {
      let written = 0;
      for (const row of rows) {
        // Up to 200,000 rows: other requests get a turn every few thousand.
        if (++written % 5_000 === 0) await new Promise((resolve) => setImmediate(resolve));
        for (const v of row) {
          if (v === null) appender.appendNull();
          else appender.appendVarchar(v);
        }
        appender.endRow();
      }
      appender.flushSync();
    } finally {
      appender.closeSync();
    }
    return await use(staging);
  } finally {
    await conn.run(`DROP TABLE IF EXISTS ${quote(staging)}`).catch(() => undefined);
  }
}

/** Runs fn in one transaction of the connection: all of it is written, or none. */
export async function inTransaction<T>(conn: DuckDBConnection, fn: () => Promise<T>): Promise<T> {
  await conn.run('BEGIN TRANSACTION');
  try {
    const result = await fn();
    await conn.run('COMMIT');
    return result;
  } catch (err) {
    await conn.run('ROLLBACK').catch(() => undefined);
    throw err;
  }
}

/** The number of rows of a table. */
export async function countRows(conn: DuckDBConnection, table: string): Promise<number> {
  return Number((await conn.runAndReadAll(`SELECT count(*) FROM ${quote(table)}`)).getRowsJson()[0]![0]);
}

/** The team's files changed: the next query reads them, not a cached result. */
export async function touchFiles(db: Db, teamId: string): Promise<void> {
  await db.query("UPDATE connections SET updated_at = now() WHERE team_id = $1 AND kind = 'files'", [teamId]);
}

/** A table written whole (an import, an extract's run): listed with where it came from, its rows and columns and who wrote it. */
export async function listTable(db: Db, teamId: string, table: string, meta: { fileName: string; rows: number; columns: TableColumn[]; by: string }): Promise<void> {
  await db.query(
    `INSERT INTO file_tables (team_id, name, file_name, rows, columns, imported_by, imported_at) VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (team_id, name) DO UPDATE SET file_name = EXCLUDED.file_name, rows = EXCLUDED.rows, columns = EXCLUDED.columns,
       imported_by = EXCLUDED.imported_by, imported_at = now()`,
    [teamId, table, meta.fileName, meta.rows, JSON.stringify(meta.columns), meta.by],
  );
  await touchFiles(db, teamId);
}

/** A table whose rows changed in place (a change from a dashboard, rows read again): its count as listed. */
export async function recountTable(db: Db, teamId: string, table: string, rows: number): Promise<void> {
  await db.query('UPDATE file_tables SET rows = $3 WHERE team_id = $1 AND name = $2', [teamId, table, rows]);
  await touchFiles(db, teamId);
}

/** Drops a table, then its row: a failure between them leaves something Files can delete again. */
export async function dropTable(db: Db, store: FileStore, teamId: string, table: string): Promise<void> {
  await store.use(teamId, (conn) => conn.run(`DROP TABLE IF EXISTS ${quote(table)}`));
  await db.query('DELETE FROM file_tables WHERE team_id = $1 AND name = $2', [teamId, table]);
  await touchFiles(db, teamId);
}
