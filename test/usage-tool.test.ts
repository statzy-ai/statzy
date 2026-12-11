import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import { recordOpen } from '../src/dashboard-opens.js';
import { usageFor } from '../src/usage-tool.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, DATASET, sampleDashboard, type World } from './helpers.js';

/**
 * get_usage (FEAT-11): who reads the team's dashboards, asked of the assistant with the web app's reach. Ana leads
 * demo/spain (the team's usage); Luis is a viewer there (only dashboards he may change: none).
 */

let world: World;
let ana: Principal;
let luis: Principal;

beforeAll(async () => {
  world = await buildWorld();
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  luis = (await authenticate(world.db, world.tokens.luisSpain))!;
  await new Workspace(world.services, ana).saveDataset(DATASET);
  const boards = new Dashboards(world.services, ana);
  for (const name of ['sales', 'forgotten']) {
    const saved = await boards.save({ name, doc: { ...sampleDashboard(), title: name === 'sales' ? 'Sales' : 'Forgotten' }, source: 'web' });
    await boards.publish(name, 'team', saved.version);
  }
  const [sales] = await world.db.query<{ id: string }>("SELECT id FROM dashboards WHERE slug = 'sales'");
  await recordOpen(world.db, sales!.id, luis.userId);
  await recordOpen(world.db, sales!.id, ana.userId);
});

afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('get_usage', () => {
  it('gives a lead the team’s usage, without anyone’s email', async () => {
    const usage = (await usageFor(world.services, ana, {})) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(usage).toMatchObject({ scope: 'team', days: 30 });
    const byName = Object.fromEntries(usage['dashboards'].map((d: { name: string }) => [d.name, d]));
    expect(byName['sales']).toMatchObject({ opens: 2, readers: 2, link_opens: 0 });
    expect(byName['forgotten']).toMatchObject({ opens: 0, readers: 0, last_opened_at: null });
    expect(JSON.stringify(usage)).not.toMatch(/@demo\.com/);
    // Everyone here used a token just now; were someone absent, they would come by name and role only.
    expect(usage['absent_members'].every((m: object) => !('email' in m))).toBe(true);
  });

  it('gives anyone else the dashboards they may change, and one only if they may', async () => {
    expect(await usageFor(world.services, luis, { days: 90 })).toEqual({ scope: 'dashboards you may change', days: 90, dashboards: [] });
    await expect(usageFor(world.services, luis, { dashboard: 'sales' })).rejects.toMatchObject({ code: 'dashboard.usage_forbidden' });
    expect(await usageFor(world.services, ana, { dashboard: 'sales' })).toMatchObject({ dashboard: 'sales', days: 30, opens: 2, readers: 2 });
  });
});
