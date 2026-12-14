import { DuckDBInstance, LIST, listValue, StatementType, VARCHAR, type DuckDBConnection, type DuckDBPreparedStatement, type DuckDBResult } from '@duckdb/node-api';
import { UserError } from '../errors.js';
import { FILES_DATABASE, FILES_URL_PREFIX, SANDBOX, type FileStore } from '../files/store.js';
import { replacePlaceholders } from '../sql-guard.js';
import { parseValueType } from '../shared/value-type.js';
import { guarded, TimeUp, tookTooLong, type Driver } from './kernel.js';
import { cancelled } from './pool.js';
import { exactDecimal, exactInteger, missingParam, quoteName } from './sql-values.js';
import {
  RESULT_BYTES,
  type ColumnInfo,
  type ConnectionSettings,
  type Connector,
  type ConnectorContext,
  type QueryOptions,
  type QueryResult,
} from './types.js';

/**
 * Files a team imported (CSV, Excel, JSON), kept as tables in a DuckDB
 * database of its own: one file per team, so a team never reaches another's.
 * The database reads nothing from disk or network (external access off,
 * extensions off, settings locked), and people's queries must be a single
 * read statement, checked by DuckDB's own parser.
 */

/** DuckDB's type for a placeholder written the platform's way ({from:Date}, {brands:Array(String)}). */
export function duckType(type: string): string {
  const { base, lists } = parseValueType(type);
  return duckValueType(base) + '[]'.repeat(lists);
}

function duckValueType(t: string): string {
  if (/^Date(32)?$/i.test(t)) return 'DATE';
  if (/^(DateTime|Timestamp)/i.test(t)) return 'TIMESTAMP';
  // ClickHouse's wide integers keep every value (hash ids reach 2^64); past 128 bits DuckDB has no number for them.
  if (/^UInt64$/i.test(t)) return 'UBIGINT';
  if (/^Int128$/i.test(t)) return 'HUGEINT';
  if (/^UInt128$/i.test(t)) return 'UHUGEINT';
  if (/^U?Int256$/i.test(t)) return 'VARCHAR';
  if (/^(U?Int(8|16|32)?|Int64|Integer|BigInt|SmallInt|TinyInt)$/i.test(t)) return 'BIGINT';
  // PostgreSQL and BigQuery call their decimals NUMERIC (BIGNUMERIC), Oracle and Snowflake NUMBER.
  if (/^(Float(32|64)?|Double|Real|Decimal|Numeric|BigNumeric|Number)/i.test(t)) return 'DOUBLE';
  if (/^Bool(ean)?$/i.test(t)) return 'BOOLEAN';
  return 'VARCHAR';
}

/**
 * {name:Type} placeholders become typed DuckDB parameters ($name). Only a
 * placeholder whose type is a value type is one: a struct literal such as
 * {a: 1} or {a: x} stays as written, and so does text in strings and comments.
 */
export function translatePlaceholders(sql: string): string {
  return replacePlaceholders(sql, 'duckdb', (name, type) => `CAST($${name} AS ${duckType(type)})`);
}

const NUMERIC = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|DECIMAL|FLOAT|DOUBLE)/;

/** Numbers as numbers when they are exact; everything else as DuckDB writes it in JSON (dates as 2026-11-01). */
function plain(value: unknown, type: string): unknown {
  if (typeof value !== 'string' || !NUMERIC.test(type)) return value;
  if (/^-?\d+$/.test(value)) return exactInteger(value);
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  // A float written with an exponent is the number it says; a decimal, when the number reads back as the same digits.
  return /e/i.test(value) || !value.includes('.') ? n : exactDecimal(value);
}

/** DuckDB's message, without the "Parser Error: " kind in front, as an error the person can fix. */
function asUserError(err: unknown): Error {
  if (err instanceof UserError) return err;
  const said = err instanceof Error ? err.message.replace(/^[A-Za-z ]+Error: /, '') : String(err);
  return new UserError(said, 'invalid', 'query.files_error', { p1: said });
}

/**
 * One read statement on a connection: checked by DuckDB's parser to be a
 * single SELECT, its placeholders bound, and its rows streamed to `out` until
 * it keeps no more (false): only the rows kept are ever held, the rest of the
 * result is never built.
 */
async function readStatement(
  conn: DuckDBConnection,
  sql: string,
  params: Record<string, unknown>,
  out: { columns(columns: ColumnInfo[]): void; row(values: unknown[]): boolean },
): Promise<void> {
  let result: DuckDBResult | undefined;
  try {
    // Parse and bind errors (an unknown column, a typo) are the person's to fix.
    let prepared: DuckDBPreparedStatement;
    try {
      const extracted = await conn.extractStatements(translatePlaceholders(sql));
      if (extracted.count !== 1) throw new UserError('Send one statement at a time.', 'invalid', 'query.one_statement');
      prepared = await extracted.prepare(0);
    } catch (err) {
      throw asUserError(err);
    }
    if (prepared.statementType !== StatementType.SELECT) {
      throw new UserError('Only read queries are allowed (SELECT, WITH or FROM). Imported files cannot be changed with SQL.', 'invalid', 'query.files_read_only');
    }
    for (let i = 1; i <= prepared.parameterCount; i++) {
      const name = prepared.parameterName(i);
      const value = params[name];
      if (value === undefined) throw missingParam(name);
      if (value === null) prepared.bindNull(i);
      else if (Array.isArray(value)) prepared.bindList(i, listValue(value.map(String)), LIST(VARCHAR));
      else prepared.bindVarchar(i, String(value));
    }
    result = await prepared.stream();
    const names = result.columnNames();
    const types = result.columnTypes().map((t) => t.toString());
    out.columns(names.map((name, i) => ({ name, type: types[i]! })));
    read: for await (const chunk of result.yieldRowsJson()) {
      for (const row of chunk) if (!out.row(row.map((v, i) => plain(v, types[i]!)))) break read;
    }
  } finally {
    try {
      result?.closeSync();
    } catch {
      // Already closed.
    }
  }
}

/** One read statement with a time limit, a row and byte limit and a way to stop it, outside any connection's turns: the assistant's compute. */
async function runRead(conn: DuckDBConnection, sql: string, options: QueryOptions): Promise<QueryResult> {
  const started = Date.now();
  const maxBytes = options.maxBytes ?? RESULT_BYTES.dashboard;
  if (options.signal?.aborted) throw cancelled();
  let timedOut = false;
  const stop = () => conn.interrupt();
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, options.timeoutMs);
  options.signal?.addEventListener('abort', stop, { once: true });
  let columns: ColumnInfo[] = [];
  const rows: unknown[][] = [];
  let truncated = false;
  let bytes = 0;
  try {
    await readStatement(conn, sql, options.params ?? {}, {
      columns: (c) => {
        columns = c;
      },
      row: (row) => {
        const size = Buffer.byteLength(JSON.stringify(row)) + 1;
        if (rows.length >= options.maxRows || bytes + size > maxBytes) {
          truncated = true;
          return false;
        }
        bytes += size;
        rows.push(row);
        return true;
      },
    });
    return { columns, rows, truncated, elapsedMs: Date.now() - started };
  } catch (err) {
    if (options.signal?.aborted) throw cancelled();
    if (timedOut) throw tookTooLong(options.timeoutMs);
    throw asUserError(err);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', stop);
  }
}

/**
 * One read statement over rows already fetched elsewhere, each set a temporary
 * table, in a fresh in-memory DuckDB with the files' sandbox (no files, no
 * network, no extensions, settings locked), less memory, one thread and
 * nothing written to disk. Closed when it returns: the assistant's compute.
 */
export async function computeOver(
  tables: NonNullable<QueryOptions['tables']>,
  sql: string,
  options: { timeoutMs: number; maxRows: number; signal?: AbortSignal | undefined },
): Promise<QueryResult> {
  const db = await DuckDBInstance.create(':memory:', { ...SANDBOX, max_memory: '256MB', threads: '1', max_temp_directory_size: '0B' });
  const conn = await db.connect();
  try {
    for (const table of tables) await loadTable(conn, table);
    // The assistant reads a tool's answer cut far shorter than a dashboard's: rows past that would be built for nothing.
    return await runRead(conn, sql, { timeoutMs: options.timeoutMs, maxRows: options.maxRows, maxBytes: RESULT_BYTES.tool, ...(options.signal ? { signal: options.signal } : {}) });
  } finally {
    conn.closeSync();
    db.closeSync();
  }
}

/** A value as the appender takes it: DuckDB casts the text to the column's type. Lists and objects go as JSON text. */
export function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/** Rows read elsewhere, as a temporary table: each column typed as its source said (lists as text). */
async function loadTable(conn: DuckDBConnection, table: NonNullable<QueryOptions['tables']>[number]): Promise<void> {
  const quote = (name: string) => quoteName(name, 'duckdb');
  const types = table.columns.map((c) => {
    const t = duckType(c.type);
    return t.endsWith('[]') ? 'VARCHAR' : t;
  });
  await conn.run(`CREATE TEMP TABLE ${quote(table.name)} (${table.columns.map((c, i) => `${quote(c.name)} ${types[i]}`).join(', ')})`);
  const appender = await conn.createAppender(table.name, 'main', 'temp');
  try {
    for (const row of table.rows) {
      for (let i = 0; i < table.columns.length; i++) {
        const v = row[i];
        if (v === null || v === undefined) appender.appendNull();
        else appender.appendVarchar(asText(v));
      }
      appender.endRow();
    }
    appender.flushSync();
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new UserError(`The rows of "${table.name}" could not be combined: ${why}`, 'invalid', 'query.combine_failed', { p1: table.name, p2: why });
  } finally {
    appender.closeSync();
  }
}

/** A statement on a team's files: its SQL and values, and rows of other connections it reads as tables. */
interface FileStatement {
  sql: string;
  params: Record<string, unknown>;
  tables: NonNullable<QueryOptions['tables']>;
}

/**
 * A team's imported files, seen as one more connection with one database named "files": a driver of the kernel, so
 * its queries take the connection's turns (the pool shares them between the team's and the areas' connectors) and
 * its slots across server processes, and keep its time limit, rows and bytes as every other connection's do.
 */
export function fileConnector(store: FileStore, settings: ConnectionSettings, context: ConnectorContext = {}): Connector {
  const teamId = settings.url.startsWith(FILES_URL_PREFIX) ? settings.url.slice(FILES_URL_PREFIX.length) : '';
  return guarded(fileDriver(store, teamId), settings, context);
}

function fileDriver(store: FileStore, teamId: string): Driver<FileStatement> {
  return {
    dialect: 'duckdb',
    bind: (sql, params, tables) => ({ sql, params, tables: tables ?? [] }),
    async run(statement, control, sink) {
      // A database inside this process: it always answers, and sets no time limit of its own.
      control.heard();
      await store.use(teamId, async (conn) => {
        let timedOut = false;
        const stop = () => conn.interrupt();
        const timer = setTimeout(() => {
          timedOut = true;
          stop();
        }, control.timeoutMs);
        control.signal.addEventListener('abort', stop, { once: true });
        try {
          // Rows from other connections, as temporary tables of this connection only: they go when it closes.
          for (const table of statement.tables) await loadTable(conn, table);
          await readStatement(conn, statement.sql, statement.params, sink);
        } catch (err) {
          if (timedOut) throw new TimeUp();
          throw err;
        } finally {
          clearTimeout(timer);
          control.signal.removeEventListener('abort', stop);
        }
      });
    },
    catalog: {
      calls: {
        databases: async () => [FILES_DATABASE],
        tables: () =>
          store.use(teamId, async (conn) => {
            const r = await conn.runAndReadAll(
              "SELECT table_name, estimated_size, comment FROM duckdb_tables() WHERE schema_name = 'main' AND NOT internal ORDER BY table_name",
            );
            // Tables starting with "__" are an import in progress.
            return (r.getRowsJson() as [string, string | number, string | null][]).filter(([name]) => !name.startsWith('__')).map(([name, size, comment]) => ({
              database: FILES_DATABASE,
              name,
              engine: 'DuckDB',
              rows: Number(size),
              comment: comment ?? '',
            }));
          }),
        columns: (_database, table) =>
          store.use(teamId, async (conn) => {
            const r = await conn.runAndReadAll(
              "SELECT column_name, data_type, comment FROM duckdb_columns() WHERE schema_name = 'main' AND table_name = $1 ORDER BY column_index",
              [table],
            );
            return (r.getRowsJson() as [string, string, string | null][]).map(([name, type, comment]) => ({ name, type, ...(comment ? { comment } : {}) }));
          }),
      },
    },
    // One more row than asked tells the sample it was cut.
    sampleQuery: (_database, table, rows) => ({ sql: `SELECT * FROM ${quoteName(table, 'duckdb')} LIMIT ${rows + 1}` }),
    explain: asUserError,
    async close() {
      // The store keeps each team's database open while it is in use.
    },
  };
}
