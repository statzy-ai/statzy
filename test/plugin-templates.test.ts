import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { wizardLines } from '../src/ai/create.js';
import { authenticate, type Principal } from '../src/auth.js';
import { Dashboards } from '../src/dashboards/service.js';
import { listGuides } from '../src/guides.js';
import { addsOf } from '../src/plugin-gallery.js';
import { addPluginGuide, offeredGuides, offeredTemplates, readTemplate, samplePrefix, shiftSample, templateForAssistant, tryTemplate } from '../src/plugin-templates.js';
import { parseManifest, PluginRegistry } from '../src/plugins.js';
import { Workspace } from '../src/workspace.js';
import { buildWorld, type World } from './helpers.js';

/**
 * Template packs (FEAT-23): plugins that bring a dashboard to start from as a bundle, sample data to try it on,
 * and guides. The project's own two (support-desk, sales-pipeline) are tried for real: their tables imported into
 * the team's files, their datasets saved on them and their dashboard saved as a draft, as the platform checks
 * anything saved. Eva edits demo/colombia; Luis only views demo/spain.
 */

let world: World;
let eva: Principal;
let luis: Principal;
let ana: Principal;

beforeAll(async () => {
  world = await buildWorld();
  eva = (await authenticate(world.db, world.tokens.evaColombia))!;
  luis = (await authenticate(world.db, world.tokens.luisSpain))!;
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
});

afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('the manifest of a template pack', () => {
  const pack = {
    name: 'acme-pack',
    version: '1.0.0',
    title: 'Acme pack',
    description: 'Templates.',
    templates: [{ id: 'desk', title: 'Desk', description: 'A desk.', good_for: 'Desks.', dashboard: 'templates/desk', sample: 'templates/desk/sample' }],
    guides: ['guides/desk'],
  };

  it('needs version 2 of the contract, so that an older server says to update', () => {
    expect(parseManifest(pack)).toEqual({ problems: [expect.stringContaining('version 2 of the platform\'s contract')] });
    expect(parseManifest({ ...pack, platform: 2 })).toHaveProperty('manifest');
  });

  it('refuses folders outside the plugin and translations of templates it does not have', () => {
    expect(parseManifest({ ...pack, platform: 2, guides: ['../elsewhere'] })).toHaveProperty('problems');
    expect(parseManifest({ ...pack, platform: 2, translations: { es: { templates: { other: { title: 'Otro' } } } } })).toEqual({
      problems: [expect.stringContaining('it has no template other')],
    });
  });

  it('says in the gallery that it adds templates and guides', () => {
    const read = parseManifest({ ...pack, platform: 2 });
    if (!('manifest' in read)) throw new Error('not read');
    expect(addsOf(read.manifest)).toEqual(['templates', 'guides']);
  });

  it('names its sample after the plugin, and refuses a template whose tables or datasets are named otherwise', () => {
    expect(samplePrefix('support-desk')).toBe('sample_support_desk_');
    const dir = mkdtempSync(join(tmpdir(), 'pack-'));
    const folder = join(dir, 'acme-pack');
    mkdirSync(join(folder, 'templates/desk/sample'), { recursive: true });
    mkdirSync(join(folder, 'templates/desk/datasets'), { recursive: true });
    mkdirSync(join(folder, 'guides/desk'), { recursive: true });
    writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ ...pack, platform: 2 }));
    writeFileSync(join(folder, 'guides/desk/SKILL.md'), '---\nname: desk\ndescription: Desks.\n---\nHow.');
    writeFileSync(
      join(folder, 'templates/desk/manifest.json'),
      JSON.stringify({
        format: 'statzy-dashboard',
        format_version: 1,
        platform: '0.3.0',
        exported: 'published',
        name: 'sample-desk',
        title: 'Desk',
        connections: [{ name: 'files', kind: 'files', dialect: 'duckdb' }],
        datasets: ['tickets'],
        components: [],
        images: [],
      }),
    );
    writeFileSync(join(folder, 'templates/desk/dashboard.json'), JSON.stringify({ title: 'Desk', data: { t: { dataset: 'tickets' } } }));
    writeFileSync(join(folder, 'templates/desk/dashboard.html'), '<section data-block="A"><pt-kpi data="t" value="n"></pt-kpi></section>');
    writeFileSync(join(folder, 'templates/desk/datasets/tickets.sql'), 'SELECT count(*) AS n FROM sample_acme_pack_tickets');
    writeFileSync(join(folder, 'templates/desk/datasets/tickets.json'), JSON.stringify({ connection: 'files' }));
    writeFileSync(join(folder, 'templates/desk/sample/tickets.csv'), 'id\n1\n');
    const plugin = PluginRegistry.load([resolvePlugins(), dir], () => undefined).get('acme-pack')!;
    expect(plugin.templates).toHaveLength(1);
    expect(() => readTemplate(plugin, plugin.templates[0]!)).toThrow(/sample_acme_pack_/);
  });
});

const resolvePlugins = () => join(process.cwd(), 'plugins');

describe("the project's template packs", () => {
  it('load with the platform, each with a template, its sample and a guide', () => {
    const offered = offeredTemplates(world.services.plugins, []);
    expect(offered.map((t) => `${t.plugin}/${t.id}`).sort()).toEqual(['sales-pipeline/sales-pipeline', 'support-desk/support-desk']);
    const desk = offered.find((t) => t.plugin === 'support-desk')!;
    expect(desk).toMatchObject({ sample: true, tables: ['sample_support_desk_tickets'], texts: { es: { title: 'Mesa de soporte' } } });
    expect(desk.layout.map((b) => b.label)).toContain('Agents');
    expect(offeredGuides(world.services.plugins, new Set()).map((g) => g.name).sort()).toEqual(['pipeline-metrics', 'support-metrics']);
  });

  it('moves the sample dates so that its last day is today, times kept', () => {
    const { tables, days } = shiftSample(
      [
        { name: 'a', file: 'a.csv', header: ['day', 'at', 'n'], rows: [['2026-12-08', '2026-12-09 10:30:00', '2026-01-01x'], ['', '2026-12-10 23:00:00', '3']] },
        { name: 'b', file: 'b.csv', header: ['closed'], rows: [['2026-12-01']] },
      ],
      new Date('2027-01-05T08:00:00Z'),
    );
    expect(days).toBe(26);
    expect(tables[0]!.rows).toEqual([
      ['2027-01-03', '2027-01-04 10:30:00', '2026-01-01x'],
      ['', '2027-01-05 23:00:00', '3'],
    ]);
    expect(tables[1]!.rows).toEqual([['2026-12-27']]);
  });

  it('tries the support desk on its sample: tables, datasets and a draft that reads them', async () => {
    const tried = await tryTemplate(world.services, eva, [], 'support-desk', 'support-desk', new Date('2027-03-10T12:00:00Z'));
    expect(tried.tables).toEqual(['sample_support_desk_tickets']);
    expect(tried.datasets.filter((d) => d.status !== 'created')).toEqual([]);
    expect(tried.dashboard).toMatchObject({ status: 'created', error: null });
    expect(tried.name).toBe('sample-support-desk');
    // The datasets' default period ends on the sample's last day, moved to today.
    const ws = new Workspace(world.services, eva);
    const totals = await ws.datasetDetail('sample_support_desk_totals');
    expect(totals.parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'to', default: '2027-03-10' })]));
    const run = await ws.runDataset({ name: 'sample_support_desk_totals' });
    expect(run.columns[0]!.name).toBe('tickets');
    expect(Number((run.rows[0] as unknown[])[0])).toBeGreaterThan(100);
    // A draft of Eva's, never published.
    const board = await new Dashboards(world.services, eva).get('sample-support-desk');
    expect(board.doc.title).toBe('Support desk');
  });

  it('keeps the dashboard of an earlier try, and moves the sample again', async () => {
    const boards = new Dashboards(world.services, eva);
    const before = await boards.get('sample-support-desk');
    const again = await tryTemplate(world.services, eva, [], 'support-desk', 'support-desk', new Date('2027-03-12T12:00:00Z'));
    expect(again.name).toBe('sample-support-desk');
    expect(again.dashboard.status).toBe('unchanged');
    expect((await boards.get('sample-support-desk')).version).toEqual(before.version);
    const totals = await new Workspace(world.services, eva).datasetDetail('sample_support_desk_totals');
    expect(totals.parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'to', default: '2027-03-12' })]));
  });

  it('tries the sales pipeline too', async () => {
    const tried = await tryTemplate(world.services, eva, [], 'sales-pipeline', 'sales-pipeline', new Date('2027-03-10T12:00:00Z'));
    expect(tried.datasets.filter((d) => d.status !== 'created')).toEqual([]);
    expect(tried.dashboard).toMatchObject({ status: 'created', error: null });
  });

  it('refuses a viewer, and a template that is not there', async () => {
    await expect(tryTemplate(world.services, luis, [], 'support-desk', 'support-desk')).rejects.toMatchObject({ code: 'template.viewer' });
    await expect(tryTemplate(world.services, eva, [], 'support-desk', 'nope')).rejects.toMatchObject({ code: 'template.not_found' });
  });

  it('gives the assistant the page and what each source held, and the wizard says to read it', () => {
    const t = templateForAssistant(world.services.plugins, [], 'sales-pipeline', 'sales-pipeline');
    expect(t.doc.html).toContain('pt-leaderboard');
    expect(t.doc.data['owners']).toMatchObject({ label: 'Deal owners', holds: expect.stringContaining('Per deal owner'), sample_sql: expect.stringContaining('sample_sales_pipeline_deals') });
    const lines = wizardLines({ phase: 'plan', template: { plugin: 'sales-pipeline', id: 'sales-pipeline', title: 'Sales pipeline', good_for: 'Sales teams.' }, canSaveDatasets: true });
    expect(lines.join('\n')).toContain('get_plugin_template (plugin "sales-pipeline", id "sales-pipeline")');
  });

  it("adds a pack's guide to a team's guides once", async () => {
    const added = await addPluginGuide(world.services, { teamId: ana.teamId, userId: ana.userId, plugin: 'support-desk', folder: 'guides/support-metrics' });
    expect(added).toMatchObject({ name: 'support-metrics', status: 'created' });
    expect((await listGuides(world.db, ana.teamId)).map((g) => g.name)).toContain('support-metrics');
    await expect(addPluginGuide(world.services, { teamId: ana.teamId, userId: ana.userId, plugin: 'support-desk', folder: 'guides/support-metrics' })).rejects.toMatchObject({
      code: 'guide.exists',
    });
    await expect(addPluginGuide(world.services, { teamId: ana.teamId, userId: ana.userId, plugin: 'support-desk', folder: 'guides/other' })).rejects.toMatchObject({
      code: 'template.guide_not_found',
    });
    expect(offeredGuides(world.services.plugins, new Set(['support-metrics'])).find((g) => g.name === 'support-metrics')?.added).toBe(true);
  });
});
