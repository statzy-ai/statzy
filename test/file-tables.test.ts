import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { FileStore } from '../src/connectors/files.js';
import { countRows, inTransaction, quote, tableColumns, withStaging } from '../src/files/tables.js';

/**
 * The steps every writer of a team's file tables shares (src/files/tables.ts):
 * rows go through a staging table that never stays behind, and a write is
 * whole or not at all. Imports, extracts and changes from a dashboard are
 * tested through their own modules.
 */
describe('writing file tables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'file-tables-'));
  const store = new FileStore(dir);
  const team = randomUUID();
  afterAll(async () => {
    await store.closeAll();
    rmSync(dir, { recursive: true, force: true });
  });
  const tables = () =>
    store.use(team, async (conn) => (await conn.runAndReadAll("SELECT table_name FROM duckdb_tables() WHERE schema_name = 'main' ORDER BY 1")).getRowsJson().map((r) => r[0]));

  it('moves staged rows into a table, typed as its columns say, and drops the staging table', async () => {
    const columns = await store.use(team, async (conn) => {
      await withStaging(
        conn,
        [
          { name: 'city', type: 'VARCHAR' },
          { name: 'sales', type: 'INTEGER' },
        ],
        [
          ['Lyon', '3'],
          ['Porto', null],
        ],
        (staging) => inTransaction(conn, () => conn.run(`CREATE TABLE ${quote('sales "by" city')} AS SELECT * FROM ${quote(staging)}`)),
      );
      expect(await countRows(conn, 'sales "by" city')).toBe(2);
      return tableColumns(conn, 'sales "by" city');
    });
    expect(columns).toEqual([
      { name: 'city', type: 'VARCHAR' },
      { name: 'sales', type: 'INTEGER' },
    ]);
    expect(await tables()).toEqual(['sales "by" city']);
  });

  it('writes nothing of a write that fails, and leaves no staging table', async () => {
    await expect(
      store.use(team, (conn) =>
        withStaging(conn, [{ name: 'n', type: 'INTEGER' }], [['1']], (staging) =>
          inTransaction(conn, async () => {
            await conn.run(`CREATE TABLE half AS SELECT * FROM ${quote(staging)}`);
            throw new Error('stopped half way');
          }),
        ),
      ),
    ).rejects.toThrow('stopped half way');
    expect(await tables()).toEqual(['sales "by" city']);
    expect(await store.use(team, (conn) => tableColumns(conn, 'half'))).toEqual([]);
  });
});
