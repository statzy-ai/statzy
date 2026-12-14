import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import { quoteName } from '../connectors/sql-values.js';
import { UserError } from '../errors.js';

/**
 * Where a team's imported files live: a DuckDB database of its own, one file per team, so a team never reaches
 * another's. It reads nothing from disk or network (external access off, extensions off, settings locked); it is
 * opened when used and closed after a while without use. The files connector (connectors/files.ts) queries it.
 */

/** The one database name file tables live under, as other connectors name theirs. */
export const FILES_DATABASE = 'files';
/** How a file store's connection row says which team it belongs to. */
export const FILES_URL_PREFIX = 'files:';
/** Tables an import fills before they become the team's table. */
export const STAGING_PREFIX = '__import_';

/** How every DuckDB database of the platform runs: reading nothing outside itself, its settings locked. */
export const SANDBOX = {
  enable_external_access: 'false',
  autoinstall_known_extensions: 'false',
  autoload_known_extensions: 'false',
  allow_community_extensions: 'false',
  lock_configuration: 'true',
  max_memory: '512MB',
  max_temp_directory_size: '2GB',
  threads: '2',
};

/** A team's database is closed after this long without use. */
const IDLE_MS = 10 * 60_000;

/**
 * A team's file that could not be opened. DuckDB lets one process write a
 * file: another server process, or a command of the platform's command line
 * run while the server runs, holds its lock (one process owns the files).
 */
const cannotOpen = (err: unknown) => {
  const why = (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 300);
  return new UserError(
    `The team's imported files could not be opened (${why}). Another server process, or a command run while the server runs, may have them open: only one process uses them at a time.`,
    'invalid',
    'files.cannot_open',
    { p1: why },
  );
};

interface OpenStore {
  instance: Promise<DuckDBInstance>;
  /** Connections in use right now. */
  users: number;
  lastUsed: number;
}

export class FileStore {
  readonly #dir: string;
  readonly #idleMs: number;
  readonly #open = new Map<string, OpenStore>();
  #sweeper: NodeJS.Timeout | undefined;

  constructor(dir: string, options: { idleMs?: number } = {}) {
    this.#dir = dir;
    this.#idleMs = options.idleMs ?? IDLE_MS;
  }

  /** Teams whose database is open now. */
  get openTeams(): string[] {
    return [...this.#open.keys()];
  }

  #store(teamId: string): OpenStore {
    if (!/^[0-9a-f-]{36}$/i.test(teamId)) throw new Error('Invalid team for a file store.');
    let hit = this.#open.get(teamId);
    if (!hit) {
      mkdirSync(this.#dir, { recursive: true });
      const instance = DuckDBInstance.create(join(this.#dir, `${teamId}.duckdb`), SANDBOX).then(
        async (db) => {
          await dropLeftovers(db);
          return db;
        },
        (err: unknown) => {
          throw cannotOpen(err);
        },
      );
      const entry: OpenStore = { instance, users: 0, lastUsed: Date.now() };
      instance.catch(() => {
        if (this.#open.get(teamId) === entry) this.#open.delete(teamId);
      });
      this.#open.set(teamId, entry);
      hit = entry;
      this.#sweeper ??= setInterval(() => this.#sweep(), Math.max(10, Math.min(60_000, this.#idleMs / 2))).unref();
    }
    return hit;
  }

  /** Runs `fn` with a connection to the team's database, opened when needed and closed after. */
  async use<T>(teamId: string, fn: (conn: DuckDBConnection) => Promise<T>): Promise<T> {
    const entry = this.#store(teamId);
    entry.users += 1;
    try {
      const conn = await (await entry.instance).connect();
      try {
        return await fn(conn);
      } finally {
        conn.closeSync();
      }
    } finally {
      entry.users -= 1;
      entry.lastUsed = Date.now();
    }
  }

  /** Closes the databases nobody used for a while; the next use opens them again. */
  #sweep(): void {
    const now = Date.now();
    for (const [teamId, entry] of this.#open) {
      if (entry.users > 0 || now - entry.lastUsed < this.#idleMs) continue;
      this.#open.delete(teamId);
      void entry.instance.then((db) => db.closeSync()).catch(() => undefined);
    }
    if (!this.#open.size && this.#sweeper) {
      clearInterval(this.#sweeper);
      this.#sweeper = undefined;
    }
  }

  async closeAll(): Promise<void> {
    if (this.#sweeper) clearInterval(this.#sweeper);
    this.#sweeper = undefined;
    const all = [...this.#open.values()];
    this.#open.clear();
    for (const entry of all) {
      try {
        (await entry.instance).closeSync();
      } catch {
        // Already closed.
      }
    }
  }
}

/** Staging tables left by an import that did not finish (the process stopped): they go when the store opens. */
async function dropLeftovers(db: DuckDBInstance): Promise<void> {
  const conn = await db.connect();
  try {
    const left = await conn.runAndReadAll(
      `SELECT table_name FROM duckdb_tables() WHERE schema_name = 'main' AND starts_with(table_name, '${STAGING_PREFIX}')`,
    );
    for (const [name] of left.getRowsJson() as [string][]) {
      await conn.run(`DROP TABLE IF EXISTS ${quoteName(name, 'duckdb')}`);
    }
  } finally {
    conn.closeSync();
  }
}
