import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import { checkRules, checksQuery, evaluate, runChecks, runDueChecks, setChecks } from '../src/dataset-checks.js';
import { importTable } from '../src/files/import.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, PASSWORD, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * What a dataset's rows must hold (DATA-9): rules on its whole result (rows, no missing value, no value twice, numbers
 * within bounds), in one aggregate query, checked once a day as whoever set them and when asked. Ana leads demo/spain;
 * Luis is a viewer there.
 */

const COLUMNS = [
  { name: 'campaign', type: 'String' },
  { name: 'sales', type: 'UInt64' },
  { name: 'note text', type: 'String' },
];

describe('the rules', () => {
  it('are whole: a known kind, a plain column of the dataset, bounds in order, at most ten', () => {
    expect(checkRules([{ kind: 'rows', min: 1 }, { kind: 'unique', column: 'campaign' }, { kind: 'range', column: 'sales', min: 0, max: 1e6 }], COLUMNS)).toEqual([
      { kind: 'rows', min: 1 },
      { kind: 'unique', column: 'campaign' },
      { kind: 'range', column: 'sales', min: 0, max: 1e6 },
    ]);
    const refused = (rules: unknown, code: string) => expect(() => checkRules(rules, COLUMNS)).toThrow(expect.objectContaining({ code }));
    refused([{ kind: 'median' }], 'dataset.check_kind');
    refused([{ kind: 'not_null', column: 'missing' }], 'dataset.no_column');
    refused([{ kind: 'not_null', column: 'note text' }], 'dataset.check_column');
    refused([{ kind: 'rows' }], 'dataset.check_bounds');
    refused([{ kind: 'rows', min: 1.5 }], 'dataset.check_rows');
    refused([{ kind: 'range', column: 'sales', min: 5, max: 1 }], 'dataset.check_order');
    refused([{ kind: 'range', column: 'sales', min: '5' }], 'dataset.check_value');
    refused('rows', 'dataset.check_list');
    refused([{ kind: 'range', column: 'campaign', min: 0 }], 'dataset.check_number');
    refused(Array.from({ length: 11 }, () => ({ kind: 'rows', min: 1 })), 'dataset.checks_many');
  });

  it('are read in one query over the whole dataset, and judged from its one row', () => {
    const rules = checkRules([{ kind: 'rows', min: 1, max: 5 }, { kind: 'not_null', column: 'campaign' }, { kind: 'unique', column: 'campaign' }, { kind: 'range', column: 'sales', max: 50 }], COLUMNS);
    const q = checksQuery('sales_by_campaign', rules, 'clickhouse');
    expect(q.sql).toBe(
      'SELECT count(*) AS pt_rows, count(q."campaign") AS pt_n1, count(q."campaign") AS pt_n2, count(DISTINCT q."campaign") AS pt_d2, min(q."sales") AS pt_lo3, max(q."sales") AS pt_hi3 FROM {{dataset:sales_by_campaign}} AS q',
    );
    expect(checksQuery('x', [{ kind: 'unique', column: 'id' }], 'mysql').sql).toContain('count(DISTINCT q.`id`)');
    const row = Object.fromEntries(q.keys.map((k, i) => [k, ['7', 6, 6, 5, 0, '60'][i]]));
    expect(evaluate(rules, row)).toEqual([
      { passed: false, count: 7 },
      { passed: false, count: 1 },
      { passed: false, count: 1 },
      { passed: false, low: 0, high: 60 },
    ]);
    // No value at all is none out of bounds.
    expect(evaluate([{ kind: 'range', column: 'sales', min: 1 }], { pt_rows: 0, pt_lo0: null, pt_hi0: null })).toEqual([{ passed: true, low: null, high: null }]);
  });
});

describe('a dataset’s checks', () => {
  let world: World;
  let app: Hono;
  let answer: unknown[][] | Error = [[7, 7, 7, 7, 10, 90]];
  const who: Record<string, Principal> = {};
  const ws = (name: string) => new Workspace(world.services, who[name]!);
  const ana = new TestClient(() => app);
  const luis = new TestClient(() => app);

  beforeAll(async () => {
    world = await buildWorld({
      rows: (sql) => {
        if (!sql.includes('pt_rows')) return Array.from({ length: 7 }, (_, i) => [`campaign_${i}`, i * 10]);
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
    who['ana'] = (await authenticate(world.db, world.tokens.anaSpain))!;
    who['luis'] = (await authenticate(world.db, world.tokens.luisSpain))!;
    await ws('ana').saveDataset(DATASET);
    await ana.req('POST', '/api/auth/login', { email: 'ana@demo.com', password: PASSWORD });
    await ana.req('POST', '/api/me/team', { team: 'demo/spain' });
    await luis.req('POST', '/api/auth/login', { email: 'luis@demo.com', password: PASSWORD });
    await luis.req('POST', '/api/me/team', { team: 'demo/spain' });
  });
  afterAll(async () => {
    await world?.files.closeAll();
    await world?.db.close();
  });

  it('are set by those who keep datasets, checked at once, and said on the dataset, the list and to the assistant', async () => {
    await expect(setChecks(world.db, ws('luis'), 'sales_by_campaign', [{ kind: 'rows', min: 1 }])).rejects.toMatchObject({ code: 'dataset.viewer' });
    world.calls.length = 0;
    const rules = [{ kind: 'rows', min: 1 }, { kind: 'not_null', column: 'campaign' }, { kind: 'unique', column: 'campaign' }, { kind: 'range', column: 'sales', min: 0, max: 50 }];
    const set = await ana.req('PUT', '/api/datasets/sales_by_campaign/checks', { checks: rules });
    expect(set).toMatchObject({ status: 200, json: { checks: { status: 'failed', results: [{ passed: true }, { passed: true }, { passed: true }, { passed: false, low: 10, high: 90 }] } } });
    // One query, over the dataset as it runs, in the query log as a check.
    expect(world.calls).toHaveLength(1);
    expect(world.calls[0]!.sql).toMatch(/^SELECT count\(\*\) AS pt_rows, .* FROM \(/);
    expect((await world.db.query("SELECT 1 FROM query_log WHERE source = 'health'")).length).toBe(1);
    expect((await ws('luis').datasetDetail('sales_by_campaign')).checks).toMatchObject({ rules: [{ kind: 'rows' }, {}, {}, { kind: 'range', max: 50 }], status: 'failed' });
    expect((await ws('luis').listDatasets()).datasets[0]).toMatchObject({ name: 'sales_by_campaign', checks: 'failed' });
    expect((await luis.req('GET', '/api/data')).json.datasets[0]).toMatchObject({ checks: 'failed' });
    // Ana looked at it herself: nobody is told.
    expect(await world.db.query("SELECT 1 FROM notifications WHERE kind = 'dataset.checks_failed'")).toHaveLength(0);
    expect((await luis.req('PUT', '/api/datasets/sales_by_campaign/checks', { checks: null })).status).toBe(403);
  });

  it('are checked again each day, once across processes, and whoever set them hears when one turns false', async () => {
    answer = [[7, 7, 7, 7, 10, 40]];
    expect(await runDueChecks(world.services)).toBe(0);
    expect(await runDueChecks(world.services, new Date(Date.now() + 25 * 3_600_000))).toBe(1);
    expect((await ws('ana').datasetDetail('sales_by_campaign')).checks).toMatchObject({ status: 'ok' });
    expect((await ws('ana').listDatasets()).datasets[0]).not.toHaveProperty('checks');
    answer = [[7, 5, 7, 6, 10, 40]];
    expect(await runDueChecks(world.services, new Date(Date.now() + 49 * 3_600_000))).toBe(1);
    const [told] = await world.db.query<{ user_id: string; subject: Record<string, string> }>("SELECT user_id, subject FROM notifications WHERE kind = 'dataset.checks_failed'");
    expect(told).toMatchObject({ user_id: who['ana']!.userId, subject: { dataset: 'sales_by_campaign', failed: '2', href: '/data/dataset/sales_by_campaign' } });
    // Still failing the next day: not told again.
    expect(await runDueChecks(world.services, new Date(Date.now() + 73 * 3_600_000))).toBe(1);
    expect(await world.db.query("SELECT 1 FROM notifications WHERE kind = 'dataset.checks_failed'")).toHaveLength(1);
  });

  it('say so when they cannot run, and stop when taken away', async () => {
    // A column that is no longer there: the check keeps the database's words, and nobody is told of a rule turning false.
    answer = new Error("Missing columns: 'gone'");
    await world.db.query("UPDATE datasets SET checks = jsonb_set(checks, '{rules}', $1) WHERE name = 'sales_by_campaign'", [JSON.stringify([{ kind: 'not_null', column: 'gone' }])]);
    const failed = await luis.req('POST', '/api/datasets/sales_by_campaign/checks/run');
    expect(failed.status).toBe(403);
    const run = await ana.req('POST', '/api/datasets/sales_by_campaign/checks/run');
    expect(run).toMatchObject({ status: 200, json: { checks: { status: 'error', results: [] } } });
    expect(run.json.checks.detail).toContain("Missing columns: 'gone'");
    expect((await ws('luis').listDatasets()).datasets[0]).toMatchObject({ checks: 'error' });
    const removed = await ana.req('PUT', '/api/datasets/sales_by_campaign/checks', { checks: [] });
    expect(removed).toMatchObject({ status: 200, json: { checks: null } });
    expect((await ws('ana').datasetDetail('sales_by_campaign')).checks).toBeUndefined();
    expect(await runDueChecks(world.services, new Date(Date.now() + 100 * 3_600_000))).toBe(0);
  });

  it('run for real on the team’s files, in DuckDB', async () => {
    await importTable(world.db, world.files, world.services.pool, who['ana']!, {
      table: 'stores',
      fileName: 'stores.csv',
      header: ['store', 'target', 'owner'],
      rows: [
        ['North', '1200', 'Ana'],
        ['South', '900', ''],
        ['South', '-5', 'Luis'],
      ],
      commaDecimals: false,
      replace: false,
    });
    await ws('ana').saveDataset({ name: 'store_targets', description: 'Targets per store.', connection: 'files', sql: 'SELECT store, target, owner FROM stores' });
    const { checks } = await setChecks(world.db, ws('ana'), 'store_targets', [
      { kind: 'rows', min: 1, max: 10 },
      { kind: 'unique', column: 'store' },
      { kind: 'range', column: 'target', min: 0 },
      { kind: 'not_null', column: 'owner' },
    ]);
    expect(checks).toMatchObject({
      status: 'failed',
      results: [{ passed: true, count: 3 }, { passed: false, count: 1 }, { passed: false, low: -5, high: 1200 }, { passed: false, count: 1 }],
    });
    // Asked again by hand.
    expect((await runChecks(world.db, ws('ana'), 'store_targets', undefined, { asked: true })).status).toBe('failed');
  });
});
