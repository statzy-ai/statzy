import type { Gate, Silence } from './pool.js';
import type { QuerySlots } from './slots.js';
import type { CredentialPower } from '../shared/credential-powers.js';
import type { SqlDialect } from '../shared/sql-dialects.js';

/** What every data source plugs into: ClickHouse, PostgreSQL and MySQL databases, the kinds plugins add, and the files a team imported (DuckDB). */

export interface ConnectionSettings {
  url: string;
  username: string;
  /** Unqualified table names resolve against this database. */
  defaultDatabase?: string;
  /**
   * The databases the team chose. When set, a connector that can ask its
   * server how it parsed a query checks the tables it names against them.
   */
  databases?: readonly string[];
  /** Per-query time limit. */
  timeoutMs: number;
  /** Rows returned at most by one query. */
  maxRows: number;
  /** Queries running at once on this connection. */
  maxConcurrent: number;
}

export interface ColumnInfo {
  name: string;
  type: string;
  comment?: string;
}

export interface TableInfo {
  database: string;
  name: string;
  engine: string;
  rows: number | null;
  comment: string;
}

/** Bytes of result one query may return: what a dashboard loads, and what a tool hands to the assistant. */
export const RESULT_BYTES = { dashboard: 20 * 1024 * 1024, tool: 2 * 1024 * 1024 };

export interface QueryOptions {
  params?: Record<string, unknown>;
  maxRows: number;
  /** Bytes of rows read at most (as the server writes them); then the result is cut and marked truncated. Default RESULT_BYTES.dashboard. */
  maxBytes?: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * Rows read on other connections, there for this query only as tables of
   * these names: how a dataset combines datasets of several connections. Only
   * the connection of imported files (DuckDB) takes them.
   */
  tables?: readonly { name: string; columns: readonly ColumnInfo[]; rows: readonly unknown[][] }[];
  /** Whose turn it takes: a person waiting for it (default), or work nobody watches, which leaves people a turn. */
  lane?: Lane;
}

/** A query a person waits for, or work nobody watches (extracts, deliveries, the daily checks). */
export type Lane = 'interactive' | 'background';

export interface QueryResult {
  columns: ColumnInfo[];
  rows: unknown[][];
  truncated: boolean;
  elapsedMs: number;
}

/** The SQL a connection speaks (src/shared/sql-dialects.ts). */
export type { SqlDialect };

/** Where a streamed query's answer goes, as it arrives: its columns once, then each row. */
export interface ExportSink {
  columns(columns: ColumnInfo[]): void;
  row(values: unknown[]): void;
}

/** How a streamed query ended: the rows it passed on, and whether it stopped at the rows or bytes asked. */
export interface StreamResult {
  rows: number;
  truncated: boolean;
  elapsedMs: number;
}

/** What a catalog read may be given: a signal that stops it when whoever asked goes away. */
export interface CatalogOptions {
  signal?: AbortSignal;
}

export interface Connector {
  dialect?: SqlDialect;
  /** Databases the credential can reach (system databases excluded). A signal stops a catalog read nobody waits for. */
  listDatabases(options?: CatalogOptions): Promise<string[]>;
  listTables(databases: readonly string[], options?: CatalogOptions): Promise<TableInfo[]>;
  describeTable(database: string, table: string, options?: CatalogOptions): Promise<ColumnInfo[]>;
  sampleRows(database: string, table: string, rows: number, options?: { maxBytes?: number; signal?: AbortSignal }): Promise<QueryResult>;
  /** Runs SQL that has already passed the read-only checks. */
  query(sql: string, options: QueryOptions): Promise<QueryResult>;
  /**
   * The same, each row passed on as it arrives instead of kept: a whole export. Connectors that cannot (imported
   * files, plugins) leave it out, and their rows are read with query.
   */
  stream?(sql: string, options: QueryOptions, sink: ExportSink): Promise<StreamResult>;
  /** What the credential may do besides reading, as the server says it. Connectors that cannot tell (plugins, imported files) leave it out. */
  credentialPowers?(options?: CatalogOptions): Promise<CredentialPower[]>;
  close(): Promise<void>;
}

/** What a connector knows of the connection it serves besides its settings. A throwaway one, to check a credential, gets none. */
export interface ConnectorContext {
  connectionId?: string;
  /** Slots shared by every server process. Without them, the queries a connection runs at once are counted in this process only. */
  slots?: QuerySlots;
  /**
   * The connection's turns and its "not answering" breaker in this process, one for every credential of the
   * connection (the team's and each area's own): they share its limit of queries at once. Without them, its own.
   */
  gate?: Gate;
  silence?: Silence;
}

export type ConnectorFactory = (settings: ConnectionSettings, password: string, context?: ConnectorContext) => Connector;
