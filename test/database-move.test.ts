import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { copyDatabase, moveDatabase } from '../src/database-move.js';
import { openDb, type Db } from '../src/db.js';
import { loadMigrations } from '../src/migrations.js';
import { buildWorld } from './helpers.js';
import { admin, freshDatabase, runPrefix, TEST_DATABASE, withDatabase } from './support/pg.js';

/**
 * An installation taken from the embedded database to PostgreSQL. The copy itself runs between two embedded
 * databases everywhere; the whole command, with a PostgreSQL server, where PLATFORM_TEST_DATABASE names one.
 */

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'statzy-move-'));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Values a copy through JavaScript, or one that forgot a case, would change; the database has an organization, a team and a person. */
async function awkwardRows(db: Db): Promise<void> {
  const [team] = await db.query<{ id: string }>('SELECT id FROM teams ORDER BY id LIMIT 1');
  const [user] = await db.query<{ id: string }>('SELECT id FROM users ORDER BY id LIMIT 1');
  const [dashboard, conversation] = [randomUUID(), randomUUID()];
  // To the microsecond, which a Date does not hold; and text that looks like nothing, or like an array's own marks.
  await db.query("UPDATE users SET created_at = '2024-02-29 23:59:59.123456+00', name = $2 WHERE id = $1", [user!.id, 'NULL {"a",\\N} \'x\' \u{1F600}\n']);
  // A column the database computes, and a number no JavaScript number holds.
  await db.query("INSERT INTO dashboards (id, team_id, slug, title, owner_id, draft_version) VALUES ($1, $2, 'sales', '', $3, 1)", [dashboard, team!.id, user!.id]);
  await db.query(`INSERT INTO dashboard_versions (dashboard_id, version, doc, source) VALUES ($1, 1, '{"title":"NULL","n":12345678901234567890.123,"none":null}', 'web')`, [dashboard]);
  // Bytes that are no text, too many to travel with the rest.
  const bytes = Buffer.alloc(3 * 1024 * 1024, Buffer.from([0, 255, 92, 34, 10]));
  for (const id of ['a', 'b']) {
    await db.query("INSERT INTO dashboard_assets (dashboard_id, id, name, mime, size, content) VALUES ($1, $2, 'logo.png', 'image/png', $3, $4)", [dashboard, id, bytes.length, bytes]);
  }
  // Numbers the database gives by itself, with one missing in the middle.
  await db.query("INSERT INTO conversations (id, team_id, user_id, model) VALUES ($1, $2, $3, 'a-model')", [conversation, team!.id, user!.id]);
  for (const turn of [1, 2, 3]) {
    await db.query("INSERT INTO conversation_changes (conversation_id, turn, dashboard_id, from_version, to_version, blocks) VALUES ($1, $2, $3, 0, 1, '')", [conversation, turn, dashboard]);
  }
  await db.query('DELETE FROM conversation_changes WHERE turn = 2');
}

/** Every reference between tables, every check, and every counter with its next number: what a copy must leave as in any database. */
async function shape(db: Db) {
  const references = await db.query("SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS d, convalidated FROM pg_constraint WHERE contype IN ('f', 'c') ORDER BY 1, 2");
  const counters = await db.query<{ name: string }>("SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'S' ORDER BY 1");
  const at: Record<string, unknown> = {};
  for (const { name } of counters) [at[name]] = await db.query(`SELECT last_value::text AS last, is_called FROM "${name}"`);
  return { references, at };
}

describe('copying the platform’s database', () => {
  let source: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const world = await buildWorld();
    source = world.db;
    close = () => world.db.close();
    await awkwardRows(source);
  }, 120_000);
  afterAll(() => close?.());

  it('takes every row as it is, with the references between tables and the counters', async () => {
    const target = await openDb({});
    try {
      const seen: string[] = [];
      const copied = await copyDatabase(source, target, (t) => seen.push(t));
      expect(seen).toEqual(expect.arrayContaining(['organizations', 'users', 'teams', 'dashboard_versions', 'dashboard_assets']));
      expect(copied.rows).toBeGreaterThan(10);
      expect(await shape(target)).toEqual(await shape(source));
      for (const table of seen) {
        const all = `SELECT md5(t::text) AS r FROM ${table} t ORDER BY 1`;
        expect(await target.query(all), table).toEqual(await source.query(all));
      }
      // The next number goes on from the last one given.
      const [next] = await target.query<{ id: string }>(
        "INSERT INTO conversation_changes (conversation_id, turn, dashboard_id, from_version, to_version, blocks) SELECT conversation_id, 4, dashboard_id, 1, 2, '' FROM conversation_changes LIMIT 1 RETURNING id::text",
      );
      expect(next!.id).toBe('4');
      // A second time there is somebody in it.
      await expect(copyDatabase(source, target)).rejects.toThrow(/holds an installation already/);
    } finally {
      await target.close();
    }
  }, 120_000);

  it('takes a row written before a check was added, which the check would refuse in a new one', async () => {
    const target = await openDb({});
    try {
      const definition = await source.query<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'team_members_managed_by'");
      await source.exec("ALTER TABLE team_members DROP CONSTRAINT team_members_managed_by; UPDATE team_members SET managed_by = 'an old way'");
      await source.exec(`ALTER TABLE team_members ADD CONSTRAINT team_members_managed_by ${definition[0]!.d}`);
      await copyDatabase(source, target);
      expect(await target.query('SELECT DISTINCT managed_by FROM team_members')).toEqual([{ managed_by: 'an old way' }]);
      await expect(target.exec("UPDATE team_members SET managed_by = 'another'")).rejects.toThrow(/team_members_managed_by/);
    } finally {
      await target.close();
    }
  }, 120_000);

  it('keeps nothing when a table of the embedded database has no place to go', async () => {
    const target = await openDb({});
    try {
      await source.exec('CREATE TABLE my_notes (id int)');
      await expect(copyDatabase(source, target)).rejects.toThrow(/not the platform's: my_notes/);
      expect(await target.query('SELECT 1 FROM users')).toEqual([]);
    } finally {
      await source.exec('DROP TABLE IF EXISTS my_notes');
      await target.close();
    }
  }, 120_000);
});

describe('database move', () => {
  const configFor = (dataDir: string, more: Record<string, string> = {}) => loadConfig({ SECRET_KEY: Buffer.alloc(32, 7).toString('base64'), DATA_DIR: dataDir, ...more });

  it('says what is missing: where to, an address that is one, an embedded database, and the server stopped', async () => {
    const empty = temp();
    await expect(moveDatabase(configFor(empty), undefined)).rejects.toThrow(/--to .*DATABASE_URL/);
    await expect(moveDatabase(configFor(empty), 'mysql://db/x')).rejects.toThrow(/not a PostgreSQL address/);
    await expect(moveDatabase(configFor(empty), 'db.example.com')).rejects.toThrow(/not a PostgreSQL address/);
    await expect(moveDatabase(configFor(empty), 'postgres://db/x')).rejects.toThrow(/no embedded database/);
    // Looking did not make one.
    expect(existsSync(join(empty, 'pg'))).toBe(false);
  });

  describe.skipIf(!TEST_DATABASE)('to a PostgreSQL server', () => {
    /** An installation on the embedded database of a data folder, as an older version left it: two migrations behind. */
    let data: string;
    const made: string[] = [];
    const emptyDatabase = async (what: string) => {
      const name = `${runPrefix()}move_${what}`;
      await admin((q) => q(`CREATE DATABASE "${name}"`));
      made.push(name);
      return withDatabase(TEST_DATABASE!, name);
    };
    beforeAll(async () => {
      data = temp();
      const known = await loadMigrations();
      // The last two are upgrades still to come.
      const db = await openDb({ dataDir: data, migrations: known.slice(0, -2) });
      await db.query("INSERT INTO organizations (id, slug, name) VALUES ($1, 'acme', 'Acme')", [randomUUID()]);
      await db.query("INSERT INTO teams (id, organization_id, slug, name) SELECT $1, id, 'sales', 'Sales' FROM organizations", [randomUUID()]);
      await db.query("INSERT INTO users (id, email, name) VALUES ($1, 'ana@example.com', 'Ana')", [randomUUID()]);
      await awkwardRows(db);
      await db.close();
    }, 120_000);
    afterAll(async () => {
      for (const name of made) await admin((q) => q(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    });

    it('moves it, brings it to this version and leaves the embedded one as it was', async () => {
      const url = await emptyDatabase('whole');
      const moved = await moveDatabase(configFor(data, { DATABASE_URL: url }), undefined);
      expect(moved.to).toMatch(/^[^@]+:\d+\/pt_.*move_whole$/);
      expect(moved.rows).toBeGreaterThanOrEqual(4);

      const target = await openDb({ url, migrate: false });
      const source = await openDb({ dataDir: data, migrate: false });
      try {
        const versions = 'SELECT version FROM schema_migrations ORDER BY version';
        const all = (await loadMigrations()).map((m) => m.version);
        expect((await target.query<{ version: number }>(versions)).map((r) => r.version)).toEqual(all);
        expect((await source.query<{ version: number }>(versions)).map((r) => r.version)).toEqual(all.slice(0, -2));
        const person = 'SELECT id::text, email, name, extract(epoch FROM created_at)::text AS at FROM users';
        expect(await target.query(person)).toEqual(await source.query(person));
        const picture = 'SELECT id, md5(content) AS content FROM dashboard_assets ORDER BY id';
        expect(await target.query(picture)).toEqual(await source.query(picture));
      } finally {
        await target.close();
        await source.close();
      }
      // Moved once: the second time there is an installation there.
      await expect(moveDatabase(configFor(data), url)).rejects.toThrow(/another version|holds an installation already/);
    }, 180_000);

    it('goes into a database a server already prepared and nobody used, and not into one with something else', async () => {
      // As a server of this version left it on its first start.
      const current = temp();
      const db = await openDb({ dataDir: current });
      await db.query("INSERT INTO users (id, email, name) VALUES ($1, 'eva@example.com', 'Eva')", [randomUUID()]);
      await db.close();
      const prepared = await freshDatabase();
      try {
        await expect(moveDatabase(configFor(current), prepared.url)).resolves.toMatchObject({ rows: 1 });
        await expect(moveDatabase(configFor(current), prepared.url)).rejects.toThrow(/holds an installation already/);
      } finally {
        await prepared.drop();
      }
      const other = await emptyDatabase('other');
      const theirs = await openDb({ url: other, migrate: false });
      await theirs.exec('CREATE TABLE invoices (id int); INSERT INTO invoices VALUES (1)');
      await expect(moveDatabase(configFor(current), other)).rejects.toThrow(/something else \(invoices\)/);
      expect(await theirs.query('SELECT id FROM invoices')).toEqual([{ id: 1 }]);
      await theirs.close();
    }, 180_000);
  });
});
