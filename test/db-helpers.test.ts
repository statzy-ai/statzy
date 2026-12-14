import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { count, maybeOne, one, openDb, SLOW_STATEMENT_MS, type Db } from '../src/db.js';
import { log } from '../src/log.js';
import { metrics } from '../src/metrics.js';

/**
 * The platform's own database (src/db.ts): rows read one at a time, a count
 * as a number whichever driver answers, every statement timed, and the pool's
 * settings read from the environment.
 */
describe("the platform's database", () => {
  let db: Db;
  beforeAll(async () => {
    db = await openDb({ dataDir: 'memory', migrate: false });
    await db.exec("CREATE TABLE t (id int PRIMARY KEY, name text); INSERT INTO t VALUES (1, 'one'), (2, 'two');");
  });
  afterAll(async () => {
    await db.close();
  });

  it('reads one row, maybe one, and a count as a number', async () => {
    expect(await one<{ name: string }>(db, 'SELECT name FROM t WHERE id = $1', [2])).toEqual({ name: 'two' });
    await expect(one(db, 'SELECT name FROM t WHERE id = $1', [3])).rejects.toThrow('A statement returned no row: SELECT name FROM t WHERE id = $1');
    expect(await maybeOne(db, 'SELECT name FROM t WHERE id = $1', [3])).toBeUndefined();
    // count(*) is a bigint, which a driver may give as text: it comes back a number.
    expect(await count(db, 'SELECT count(*) FROM t')).toBe(2);
    expect(await count(db, 'SELECT max(id) FROM t WHERE id > 5')).toBe(0);
  });

  it('times every statement, and logs a slow one by its start, never its values', async () => {
    const before = metrics.dbSeconds.render();
    const warn = vi.spyOn(log, 'warn');
    try {
      await db.query('SELECT name FROM t WHERE id = $1', [1]);
      expect(warn).not.toHaveBeenCalled();
      const sql = `SELECT pg_sleep(${(SLOW_STATEMENT_MS + 100) / 1000}) AS slept,
                          $1::text AS given, 'a long statement, cut where the log line ends' AS rest`;
      await db.query(sql, ['a secret parameter']);
      expect(warn).toHaveBeenCalledTimes(1);
      const [scope, message, fields] = warn.mock.calls[0]!;
      expect(scope).toBe('db');
      expect(message).toBe('A statement of the platform took long');
      expect((fields as { statement: string }).statement).toBe(sql.replace(/\s+/g, ' ').slice(0, 80));
      expect(JSON.stringify(fields)).not.toContain('a secret parameter');
      expect((fields as { ms: number }).ms).toBeGreaterThanOrEqual(SLOW_STATEMENT_MS);
    } finally {
      warn.mockRestore();
    }
    const after = metrics.dbSeconds.render();
    expect(after).not.toBe(before);
    expect(after).toMatch(/platform_db_statement_duration_seconds_count\{statement="select"\} \d+/);
  });

  it('reads the pool size and the statement timeout from the environment', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const base = { SECRET_KEY: key };
    expect(loadConfig(base)).toMatchObject({ databasePoolSize: 10, databaseStatementTimeoutMs: null });
    expect(loadConfig({ ...base, DATABASE_POOL_SIZE: '25', DATABASE_STATEMENT_TIMEOUT: '120' })).toMatchObject({ databasePoolSize: 25, databaseStatementTimeoutMs: 120_000 });
    expect(loadConfig({ ...base, DATABASE_STATEMENT_TIMEOUT: '0' }).databaseStatementTimeoutMs).toBeNull();
    expect(() => loadConfig({ ...base, DATABASE_POOL_SIZE: '0' })).toThrow('DATABASE_POOL_SIZE must be a whole number from 1 to 200');
    expect(() => loadConfig({ ...base, DATABASE_STATEMENT_TIMEOUT: '2.5' })).toThrow('DATABASE_STATEMENT_TIMEOUT must be a whole number');
  });
});
