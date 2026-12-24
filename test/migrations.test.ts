import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.js';
import { checksumOf, loadMigrations, migrate, SCHEMA_VERSION } from '../src/migrations.js';

/**
 * Migrations are one file each in src/migrations, found by their names. What
 * branches adding migrations at the same time could break is refused or said.
 */

const folders: string[] = [];
afterEach(() => {
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** A folder of migration files, as `{ file: [version, sql] }`. */
function folder(files: Record<string, [number, string]>): URL {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  folders.push(dir);
  for (const [name, [version, sql]] of Object.entries(files)) writeFileSync(join(dir, name), `export default { version: ${version}, sql: ${JSON.stringify(sql)} };\n`);
  return pathToFileURL(`${dir}/`);
}

describe('the platform’s migrations', () => {
  it('are found in order, one per version, the newest being the schema this code knows', async () => {
    const all = await loadMigrations();
    expect(all.length).toBeGreaterThanOrEqual(60);
    expect(all.map((m) => m.version)).toEqual([...all.map((m) => m.version)].sort((a, b) => a - b));
    expect(new Set(all.map((m) => m.version)).size).toBe(all.length);
    expect(all.at(-1)!.version).toBe(SCHEMA_VERSION);
    expect(all[0]!.name).toMatch(/^0001-/);
  });

  it('refuse two files with the same version, which would leave one never applied', async () => {
    const dir = folder({ '0001-a.js': [1, 'SELECT 1'], '0002-b.js': [2, 'SELECT 1'], '0002-c.js': [2, 'SELECT 1'] });
    await expect(loadMigrations(dir)).rejects.toThrow(/Two migrations share a version: 2 \(0002-b, 0002-c\)/);
  });

  it('refuse a file whose name and version disagree', async () => {
    const dir = folder({ '0003-a.js': [4, 'SELECT 1'] });
    await expect(loadMigrations(dir)).rejects.toThrow(/name and its version must agree/);
  });

  it('keep what each applied migration said, and warn when a released one was edited', async () => {
    const db = await openDb({ dataDir: 'memory' });
    try {
      const first = await loadMigrations(folder({ '1001-things.js': [1001, 'CREATE TABLE things (id int)'] }));
      await migrate(db, first);
      const kept = await db.query<{ version: number; checksum: string }>('SELECT version, checksum FROM schema_migrations WHERE version > 1000');
      expect(kept).toEqual([{ version: 1001, checksum: checksumOf('CREATE TABLE things (id int)') }]);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const edited = await loadMigrations(
        folder({ '1001-things.js': [1001, 'CREATE TABLE things (id bigint)'], '1002-more.js': [1002, 'ALTER TABLE things ADD COLUMN name text'] }),
      );
      await migrate(db, edited);
      expect(warn.mock.calls.flat().join(' ')).toMatch(/edited after it was applied.*migration=1001-things/);
      // An upgrade says what it applies.
      expect(log.mock.calls.flat().join(' ')).toMatch(/Applying a migration \(migration=1002-more\)/);
      expect((await db.query('SELECT version FROM schema_migrations WHERE version > 1000')).length).toBe(2);
    } finally {
      await db.close();
    }
  });

  /**
   * Keys with no index that starts with their column, each with why it can do
   * without: PostgreSQL reads the whole table to check one of these when the
   * row it points at is deleted. A key to a row nobody deletes needs no line
   * here (NEVER_DELETED).
   */
  const WITHOUT_INDEX: Record<string, string> = {
    'ai_model_roles.model_id': 'a handful of rows for the installation',
    'team_ai_models.model_id': 'a row for each team and model',
    'conversations.model_id': 'a model is deleted once in years, by an installation admin',
    'app_actions.app_id': 'an app is deleted once in years, by an organization admin',
    'app_sign_ins.app_id': 'rows live for minutes',
    'connection_access.area_id': 'a row for each connection and team or area it is limited to',
    'dashboards.area_id': 'an area is deleted a few times a year',
    'analysis_schedule_channels.channel_id': 'a row for each investigation and channel',
    'dashboard_schedule_channels.channel_id': 'a row for each delivery and channel',
    'connections.agent_id': 'tens of rows',
    'teams.design_system_id': 'tens of rows',
    'dataset_extracts.dataset_id': 'a row for each copy kept of a source',
  };
  /** Rows the platform archives, renames or keeps: nothing in src deletes one. */
  const NEVER_DELETED = ['users', 'teams', 'organizations', 'eval_runs'];

  it('index each key that is checked when a row is deleted, or say why not', async () => {
    const db = await openDb({ dataDir: 'memory' });
    try {
      const unindexed = await db.query<{ key: string; to: string }>(
        `SELECT c.conrelid::regclass::text || '.' || a.attname AS key, c.confrelid::regclass::text AS to
           FROM pg_constraint c
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          WHERE c.contype = 'f'
            AND NOT EXISTS (
                  SELECT 1 FROM pg_index i
                   WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
                     -- An index of only the rows that have the key serves too; one of only some of them does not.
                     AND (i.indpred IS NULL OR pg_get_expr(i.indpred, i.indrelid) = '(' || quote_ident(a.attname) || ' IS NOT NULL)'))
          ORDER BY 1`,
      );
      expect(unindexed.filter((k) => !NEVER_DELETED.includes(k.to)).map((k) => k.key)).toEqual(Object.keys(WITHOUT_INDEX).sort());
    } finally {
      await db.close();
    }
  });

  it('delete no person, team or organization, so the keys to them need no index', () => {
    const root = join(import.meta.dirname, '..', 'src');
    const deletes = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.startsWith('migrations'))
      .flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/DELETE FROM (\w+)/g)].map((m) => ({ file: f, table: m[1]! })));
    expect(deletes.length).toBeGreaterThan(20);
    expect(deletes.filter((d) => NEVER_DELETED.includes(d.table))).toEqual([]);
  });

  it('give every table a key', async () => {
    const db = await openDb({ dataDir: 'memory' });
    try {
      const bare = await db.query(
        `SELECT c.relname FROM pg_class c
          WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
            AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary)`,
      );
      expect(bare).toEqual([]);
    } finally {
      await db.close();
    }
  });
});
