import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config.js';
import { count, openDb, type Db } from './db.js';
import { UserError } from './errors.js';
import { loadMigrations, migrate, SCHEMA_VERSION } from './migrations.js';
import { lockEmbedded } from './runtime.js';

/**
 * Takes an installation from the embedded database to a PostgreSQL server:
 * every row of every table, in one transaction of the server, compared with
 * what it was copied from before it is kept. The embedded database is only
 * read, so the way back is to start the server without DATABASE_URL again.
 *
 * Both sides are PostgreSQL and get their tables from the same migrations,
 * so only rows travel, as the text PostgreSQL itself writes for each value:
 * a JavaScript date or number on the way would round what it cannot hold.
 */

export interface Moved {
  /** Where to, without the password: host:port/database. */
  to: string;
  tables: number;
  rows: number;
}

/** A piece of a table never holds much more than this in memory, unless one row alone does. */
const PIECE_BYTES = 2 * 1024 * 1024;
const PIECE_ROWS = 1_000;

interface Table {
  name: string;
  columns: { name: string; type: string; generated: boolean }[];
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const names = (columns: Table['columns']) => columns.map((c) => quote(c.name)).join(', ');

/** The tables of the platform and their columns; the record of migrations is each database's own. */
async function tablesOf(db: Db): Promise<Table[]> {
  const rows = await db.query<{ table: string; column: string; type: string; generated: boolean }>(
    `SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS type, a.attgenerated <> '' AS generated
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname <> 'schema_migrations' AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum`,
  );
  const tables = new Map<string, Table>();
  for (const r of rows) {
    const table = tables.get(r.table) ?? { name: r.table, columns: [] };
    table.columns.push({ name: r.column, type: r.type, generated: r.generated });
    tables.set(r.table, table);
  }
  return [...tables.values()];
}

/** The migrations a database has, in order; none when it was never migrated. */
async function versionsOf(db: Db): Promise<number[]> {
  if (!(await db.query("SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = 'schema_migrations'")).length) return [];
  return (await db.query<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version')).map((r) => r.version);
}

/** What tells two copies of a table apart, whatever the order of their rows: how many there are, and the sum of a hash of each. */
async function fingerprint(db: Db, table: Table): Promise<{ rows: number; sum: string }> {
  const [r] = await db.query<{ rows: string; sum: string }>(
    `SELECT count(*)::text AS rows, coalesce(sum(('x' || left(md5(ROW(${names(table.columns)})::text), 16))::bit(64)::bigint::numeric), 0)::text AS sum FROM ${quote(table.name)}`,
  );
  return { rows: Number(r!.rows), sum: r!.sum };
}

/** Copies a table's rows a piece at a time: which rows go in each is decided by their size, before any is read whole. */
async function copyRows(from: Db, to: Db, table: Table): Promise<void> {
  const columns = table.columns.filter((c) => !c.generated);
  // Neither reads the values themselves; a byte of a bytea takes two characters as text.
  const size = columns
    .map((c) => (c.type === 'bytea' ? `coalesce(2 * octet_length(${quote(c.name)}), 0)` : c.type === 'text' ? `coalesce(octet_length(${quote(c.name)}), 0)` : `coalesce(pg_column_size(${quote(c.name)}), 0)`))
    .join(' + ');
  const read = `SELECT ${columns.map((c, i) => `${quote(c.name)}::text AS c${i}`).join(', ')} FROM ${quote(table.name)} WHERE ctid = ANY($1::text::tid[])`;
  // OVERRIDING SYSTEM VALUE: a number the database gives by itself keeps the one it had.
  const write = `INSERT INTO ${quote(table.name)} (${names(columns)}) OVERRIDING SYSTEM VALUE
    SELECT ${columns.map((c, i) => `c${i}::${c.type}`).join(', ')} FROM unnest(${columns.map((_, i) => `$${i + 1}::text[]`).join(', ')}) AS r(${columns.map((_, i) => `c${i}`).join(', ')})`;

  let piece: string[] = [];
  let bytes = 0;
  const flush = async () => {
    if (!piece.length) return;
    const rows = await from.query<Record<string, string | null>>(read, [`{${piece.map((at) => `"${at}"`).join(',')}}`]);
    await to.query(
      write,
      columns.map((_, i) => rows.map((r) => r[`c${i}`] ?? null)),
    );
    piece = [];
    bytes = 0;
  };
  await from.exec(`DECLARE sizes NO SCROLL CURSOR FOR SELECT ctid::text AS at, (${size})::int8::text AS bytes FROM ${quote(table.name)}`);
  for (;;) {
    const next = await from.query<{ at: string; bytes: string }>(`FETCH ${PIECE_ROWS} FROM sizes`);
    for (const row of next) {
      if (piece.length && (bytes + Number(row.bytes) > PIECE_BYTES || piece.length >= PIECE_ROWS)) await flush();
      piece.push(row.at);
      bytes += Number(row.bytes);
    }
    if (next.length < PIECE_ROWS) break;
  }
  await flush();
  await from.exec('CLOSE sizes');
}

/**
 * Copies every row of one database into another with the same tables and nobody in it, all or nothing.
 * `onTable` hears of each table with rows, once copied.
 */
export async function copyDatabase(from: Db, to: Db, onTable: (table: string, rows: number) => void = () => undefined): Promise<{ tables: number; rows: number }> {
  return from.transaction((source) =>
    to.transaction(async (target) => {
      await source.exec("SET TRANSACTION READ ONLY; SET LOCAL TimeZone = 'UTC'");
      // Both write dates, numbers and binary values the same way, whatever each server is set to; and no statement is cut short.
      await target.exec("SET LOCAL statement_timeout = 0; SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, MDY'; SET LOCAL IntervalStyle = 'postgres'; SET LOCAL bytea_output = 'hex'; SET LOCAL extra_float_digits = 1");
      const tables = await tablesOf(source);
      const there = new Set((await tablesOf(target)).map((t) => t.name));
      const missing = tables.filter((t) => !there.has(t.name)).map((t) => t.name);
      if (missing.length) throw new UserError(`The embedded database holds tables that are not the platform's: ${missing.join(', ')}. Take them out first: nothing is left behind without saying so.`);
      const all = tables.map((t) => quote(t.name)).join(', ');
      // A server started on it at this moment waits, and finds the installation already there.
      await target.exec(`LOCK TABLE ${all} IN ACCESS EXCLUSIVE MODE`);
      const people = await count(target, 'SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM organizations)');
      if (people > 0) throw new UserError('That PostgreSQL database holds an installation already, with its people or organizations. Move to an empty database.');

      // Tables refer to each other and to themselves: the references go while the rows come in, whatever the order, and
      // putting them back checks every one. With them go the checks added without looking at the rows already
      // written (NOT VALID), which would refuse here an old row the embedded database keeps.
      const references = await target.query<{ table: string; name: string; definition: string }>(
        `SELECT c.relname AS "table", k.conname AS name, pg_get_constraintdef(k.oid) AS definition
           FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
          WHERE (k.contype = 'f' OR (k.contype = 'c' AND NOT k.convalidated)) AND c.relnamespace = 'public'::regnamespace ORDER BY c.relname, k.conname`,
      );
      for (const r of references) await target.exec(`ALTER TABLE ${quote(r.table)} DROP CONSTRAINT ${quote(r.name)}`);
      // What a server that started there and that nobody used yet may have written: its jobs, its settings.
      await target.exec(`TRUNCATE ${all}`);

      let rows = 0;
      for (const table of tables) {
        await copyRows(source, target, table);
        const [was, is] = [await fingerprint(source, table), await fingerprint(target, table)];
        if (was.rows !== is.rows || was.sum !== is.sum) throw new Error(`The copy of ${table.name} is not the same as the original (${was.rows} rows, ${is.rows} copied). Nothing was kept.`);
        if (was.rows) onTable(table.name, was.rows);
        rows += was.rows;
      }

      for (const r of references) await target.exec(`ALTER TABLE ${quote(r.table)} ADD CONSTRAINT ${quote(r.name)} ${r.definition}`);
      // The next number of each counter goes on from where it was.
      const counters = await source.query<{ name: string }>("SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'S'");
      for (const { name } of counters) {
        const [at] = await source.query<{ last: string; called: boolean }>(`SELECT last_value::text AS last, is_called AS called FROM ${quote(name)}`);
        await target.query('SELECT setval($1::regclass, $2::bigint, $3)', [quote(name), at!.last, at!.called]);
      }
      return { tables: tables.length, rows };
    }),
  );
}

/** Where an address points, without its password, for a message. */
function placeOf(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new UserError('That is not a PostgreSQL address: postgres://user:password@host:5432/database.');
  }
  if (!['postgres:', 'postgresql:'].includes(u.protocol)) throw new UserError('That is not a PostgreSQL address: postgres://user:password@host:5432/database.');
  return `${u.hostname || 'localhost'}:${u.port || 5432}${u.pathname}`;
}

/** Moves the installation in the data folder to a PostgreSQL server: `to`, or DATABASE_URL when it is not given. */
export async function moveDatabase(config: Config, to: string | undefined, onTable?: (table: string, rows: number) => void): Promise<Moved> {
  const url = to ?? config.databaseUrl;
  if (!url) throw new UserError('Say where: database move --to <postgres://user:password@host:5432/database>, or set DATABASE_URL.');
  const place = placeOf(url);
  const folder = join(config.dataDir, 'pg');
  if (!existsSync(folder) || !readdirSync(folder).length) throw new UserError(`There is no embedded database in ${folder}: nothing to move. DATA_DIR says which data folder to look in.`);
  const unlock = lockEmbedded(config.dataDir);
  try {
    // As they are: neither is migrated by being looked at.
    const source = await openDb({ dataDir: config.dataDir, migrate: false });
    try {
      const target = await openDb({ url, migrate: false, poolSize: 1 });
      try {
        const applied = await versionsOf(source);
        if (!applied.length) throw new UserError(`The embedded database in ${folder} is empty: nothing to move.`);
        const known = await loadMigrations();
        if (applied.some((v) => !known.some((m) => m.version === v))) {
          throw new UserError(`The embedded database was upgraded by a newer version of the platform (schema ${Math.max(...applied)}; this one knows up to ${SCHEMA_VERSION}). Move it with that version.`);
        }
        const there = await versionsOf(target);
        const others = await tablesOf(target);
        if (!there.length && others.length) throw new UserError(`The PostgreSQL database ${place} holds tables of something else (${others.slice(0, 5).map((t) => t.name).join(', ')}). Move to an empty database.`);
        // The tables as they are in the embedded database: one left by an older version is upgraded after the move, as any database is.
        if (!there.length) await migrate(target, known.filter((m) => applied.includes(m.version)));
        else if (there.join() !== applied.join()) throw new UserError(`The PostgreSQL database ${place} was set up by another version of the platform. Move to an empty database.`);
        const moved = await copyDatabase(source, target, onTable);
        await migrate(target, known);
        return { to: place, ...moved };
      } finally {
        await target.close();
      }
    } finally {
      await source.close();
    }
  } finally {
    unlock();
  }
}
