import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import { MemoryResults } from '../src/results.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, PASSWORD, sampleDashboard, type World } from './helpers.js';
import { TestClient } from './support/http.js';

/**
 * Where a table is used (DATA-9, the light part): the tables each dataset's query reads, on its page, in the list
 * that can be searched by table, and for the assistant, the datasets that read a table with the dashboards that
 * read them: what a change to that table reaches.
 */

let world: World;
let app: Hono;
let ana: Principal;
let ws: Workspace;

beforeAll(async () => {
  world = await buildWorld();
  app = createApp(world.services, { host: '127.0.0.1', locale: 'en-US' }).app as unknown as Hono;
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  const services = { ...world.services, results: new MemoryResults() };
  ws = new Workspace(services, ana);
  // sales_by_campaign reads orders; a dashboard reads it.
  await ws.saveDataset(DATASET);
  await ws.saveDataset({
    name: 'customers_orders',
    description: 'Orders per customer.',
    sql: 'WITH c AS (SELECT id, name FROM sales_es.customers) SELECT c.name, count() AS n FROM orders o JOIN c ON c.id = o.customer GROUP BY c.name',
  });
  await ws.saveDataset({ name: 'stock_left', description: 'Stock.', sql: 'SELECT item, sum(qty) AS qty FROM stock GROUP BY item' });
  const boards = new Dashboards(services, ana);
  await boards.save({ name: 'sales', doc: sampleDashboard(), source: 'mcp' });
});
afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('the tables a dataset reads', () => {
  it('are on its page, without the parts its WITH names', async () => {
    expect((await ws.datasetDetail('customers_orders')).tables).toEqual(['customers', 'orders']);
    expect((await ws.datasetDetail('sales_by_campaign')).tables).toEqual(['orders']);
  });

  it('stay out of the short list the assistant reads, unless asked for', async () => {
    const short = (await ws.listDatasets()).datasets;
    expect(short.every((d) => !('tables' in d))).toBe(true);
    const full = (await ws.listDatasets({ tables: true })).datasets;
    expect(Object.fromEntries(full.map((d) => [d.name, (d as { tables?: string[] }).tables]))).toEqual({
      customers_orders: ['customers', 'orders'],
      sales_by_campaign: ['orders'],
      stock_left: ['stock'],
    });
  });

  it('answer which datasets read a table, and the dashboards that read those: what a change to it reaches', async () => {
    const found = await ws.datasetSummaries({ reads_table: 'Sales_ES."ORDERS"' });
    expect(found.datasets.map((d) => [d.name, (d as { used_by?: string[] }).used_by])).toEqual([
      ['customers_orders', []],
      ['sales_by_campaign', ['Sales']],
    ]);
    expect(found.note).toContain('"orders"');
    expect((await ws.listDatasets({ reads_table: 'nowhere' })).datasets).toEqual([]);
    // A part a WITH names is not a table.
    expect((await ws.listDatasets({ reads_table: 'c' })).datasets).toEqual([]);
  });

  it('come with the team’s data in the web app', async () => {
    const browser = new TestClient(() => app);
    await browser.req('POST', '/api/auth/login', { email: 'ana@demo.com', password: PASSWORD });
    await browser.req('POST', '/api/me/team', { team: 'demo/spain' });
    const data = await browser.req('GET', '/api/data');
    expect(data.json.datasets.find((d: { name: string }) => d.name === 'stock_left')).toMatchObject({ tables: ['stock'] });
    const one = await browser.req('GET', '/api/datasets/customers_orders');
    expect(one.json).toMatchObject({ tables: ['customers', 'orders'] });
  });
});
