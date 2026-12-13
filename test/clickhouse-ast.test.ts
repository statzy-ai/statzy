import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClickHouseConnector } from '../src/connectors/clickhouse.js';
import type { Connector } from '../src/connectors/types.js';

/**
 * The check of a query a person wrote against how ClickHouse parsed it (EXPLAIN AST), through the real connector
 * on a stand-in server: a tree too long to read is refused before anything runs, a query that passed is not asked
 * about again, and the queries remembered as passed are the latest 2,000, so the oldest is asked about again.
 */

const lines = (rows: unknown[][]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
const SELECT_ONE_AST = ['SelectWithUnionQuery (children 1)', ' ExpressionList (children 1)', '  SelectQuery (children 1)', '   ExpressionList (children 1)', '    Literal UInt64_1'];
/** The longest tree read (clickhouse.ts), and how many queries are remembered as passed. */
const MAX_AST_LINES = 20_000;
const PASSED_KEPT = 2_000;

const state = { treeLines: SELECT_ONE_AST.length, explained: [] as string[], ran: [] as string[] };
const server = createServer(async (req, res) => {
  let sql = '';
  for await (const chunk of req) sql += chunk;
  if (sql.startsWith('EXPLAIN AST')) {
    state.explained.push(sql.slice('EXPLAIN AST '.length));
    // SELECT 1, 1, 1…: as many literals as make the tree that long.
    const literals = state.treeLines - 4;
    const tree = [...SELECT_ONE_AST.slice(0, 3), `   ExpressionList (children ${literals})`, ...Array.from({ length: literals }, () => '    Literal UInt64_1')];
    return res.end(lines([['explain'], ['String'], ...tree.map((l) => [l])]));
  }
  state.ran.push(sql);
  res.end(lines([['n'], ['UInt64'], [1]]));
});
let conn: Connector;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  conn = createClickHouseConnector({ url, username: 'pt_reader', databases: ['sales_db'], timeoutMs: 10_000, maxRows: 100, maxConcurrent: 32 }, '');
});

afterAll(async () => {
  await conn?.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const ask = (sql: string) => conn.query(sql, { maxRows: 10, timeoutMs: 10_000 });
const ranQuery = (sql: string) => state.ran.some((r) => r.startsWith(sql));

describe('the check of a parsed query', () => {
  it('refuses a tree too long to read, and runs nothing', async () => {
    state.treeLines = MAX_AST_LINES + 1;
    try {
      await expect(ask('SELECT 1 AS long_tree')).rejects.toMatchObject({ code: 'query.too_long_to_check' });
      expect(ranQuery('SELECT 1 AS long_tree')).toBe(false);
      // A tree of exactly the longest read is read whole.
      state.treeLines = MAX_AST_LINES;
      await expect(ask('SELECT 1 AS just_fits')).resolves.toMatchObject({ rows: [[1]] });
    } finally {
      state.treeLines = SELECT_ONE_AST.length;
    }
  });

  it('asks about a query that passed once, until 2,000 others passed after it', async () => {
    const first = 'SELECT 1 AS first';
    await ask(first);
    await ask(first);
    expect(state.explained.filter((s) => s.startsWith(first))).toHaveLength(1);
    // Many at once, all after the first: which of them came last does not matter.
    for (let i = 0; i < PASSED_KEPT; i += 100) await Promise.all(Array.from({ length: 100 }, (_, j) => ask(`SELECT 1 AS q${i + j}`)));
    await ask(first);
    expect(state.explained.filter((s) => s.startsWith(first))).toHaveLength(2);
    // One of the latest is still remembered.
    const asked = state.explained.length;
    await ask(`SELECT 1 AS q${PASSED_KEPT - 1}`);
    expect(state.explained).toHaveLength(asked);
  }, 60_000);
});
