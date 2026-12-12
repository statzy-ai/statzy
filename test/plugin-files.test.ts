import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Hono } from 'hono';
import { folderProblems, parseManifest, pluginClashes, PluginRegistry } from '../src/plugins.js';
import { staticRoutes } from '../src/http/static.js';
import { askedDataFile } from '../src/render.js';
import { addsOf } from '../src/plugin-gallery.js';
import { validateDashboard, type ValidationContext } from '../src/dashboards/validate.js';
import { sampleDashboard } from './helpers.js';

/*
 * Plugins' data files (FRAME-16): a map's geography, named in the manifest, served only by that name, listed in
 * the frame's page and handed to a component when it draws. Maps of regions come from plugins of their own.
 */

const registry = PluginRegistry.load([resolve('plugins'), resolve('gallery/src')], () => undefined);

const regions = {
  name: 'regions-test',
  version: '1.0.0',
  title: 'Regions',
  description: 'Regions of somewhere.',
  platform: 3,
  files: [{ name: 'test-regions', path: 'geo/regions.json', kind: 'map', title: 'Regions', license: 'Made up for a test.' }],
};

describe('a plugin’s data files', () => {
  it('are a manifest’s part of contract 3, and a map says under what terms its shapes are', () => {
    expect(parseManifest(regions)).toHaveProperty('manifest');
    expect(parseManifest({ ...regions, platform: 2 })).toEqual({ problems: ['data files came with version 3 of the platform\'s contract: say "platform": 3'] });
    expect(parseManifest({ ...regions, files: [{ ...regions.files[0], license: undefined }] })).toEqual({
      problems: ['file test-regions: a map says where its shapes come from and under what terms, in "license"'],
    });
    expect(parseManifest({ ...regions, files: [regions.files[0], regions.files[0]] })).toEqual({ problems: ['file test-regions is there twice'] });
    // Only .json files inside the plugin, by a plain path.
    expect(parseManifest({ ...regions, files: [{ ...regions.files[0], path: '../elsewhere/regions.json' }] })).toHaveProperty('problems');
    expect(parseManifest({ ...regions, files: [{ ...regions.files[0], path: 'geo/regions.js' }] })).toHaveProperty('problems');
    // A plugin of nothing but files adds something; a translation names files it has.
    expect(parseManifest({ ...regions, translations: { es: { files: { 'test-regions': { title: 'Regiones' } } } } })).toHaveProperty('manifest');
    expect(parseManifest({ ...regions, translations: { es: { files: { other: { title: 'Otro' } } } } })).toEqual({ problems: ['translations.es.files: it has no file other'] });
  });

  it('let an enum take the names of the files of a kind, and nothing else does', () => {
    const component = (attribute: Record<string, unknown>) => ({
      ...regions,
      files: [],
      entry: 'index.js',
      components: [{ tag: 'pt-test-map', title: 'Map', description: 'A map.', example: '<pt-test-map></pt-test-map>', attributes: { map: { description: 'Which map.', ...attribute } } }],
    });
    expect(parseManifest(component({ type: 'enum', files: 'map' }))).toHaveProperty('manifest');
    expect(parseManifest(component({ type: 'string', files: 'map' }))).toEqual({ problems: ['pt-test-map.map: only an enum takes its values from "files"'] });
    expect(parseManifest(component({ type: 'enum', files: 'map', values: ['world'] }))).toEqual({
      problems: ['pt-test-map.map: an enum of "files" has no "values" of its own: they are the names of the files'],
    });
    expect(parseManifest(component({ type: 'enum', files: 'pictures' }))).toHaveProperty('problems');
  });

  it('must be in the plugin’s folder, and never in the folder of its server code', () => {
    const { manifest } = parseManifest(regions) as { manifest: Parameters<typeof folderProblems>[1] };
    expect(folderProblems('/x/regions-test', manifest, () => true)).toEqual([]);
    expect(folderProblems('/x/regions-test', manifest, () => false)).toEqual(['file test-regions: geo/regions.json not found']);
    const served = { ...manifest, server: 'geo/index.js' };
    expect(folderProblems('/x/regions-test', served, () => true)).toEqual(["file test-regions: geo/regions.json is in the server module's folder, which browsers never get"]);
  });

  it('are the platform’s by name: a second plugin with one of them is not loaded', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plugin-files-'));
    try {
      for (const name of ['regions-test', 'regions-twin']) {
        mkdirSync(join(dir, name, 'geo'), { recursive: true });
        writeFileSync(join(dir, name, 'plugin.json'), JSON.stringify({ ...regions, name }));
        writeFileSync(join(dir, name, 'geo', 'regions.json'), '{"type":"FeatureCollection","features":[]}');
      }
      const skipped: string[] = [];
      const loaded = PluginRegistry.load(dir, (m) => skipped.push(m));
      expect(loaded.list().map((p) => p.name)).toEqual(['regions-test']);
      expect(skipped).toEqual(['Plugin "regions-twin" skipped: file test-regions already defined by another plugin']);
      expect(pluginClashes({ components: [], connectors: [], formats: [], files: regions.files as never }, loaded.list())).toEqual([
        'the file test-regions is the plugin "regions-test"\'s',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('give the map component a choice of every map the plugins carry, and say what each holds', () => {
    const shipped = PluginRegistry.load(resolve('plugins'), () => undefined);
    expect(shipped.components(['maps']).get('pt-map')!.attributes['map']!.values).toEqual(['world']);
    // A plugin of nothing but maps has nothing to enable: its maps are every team's that draws maps.
    const map = registry.components(['maps']).get('pt-map')!.attributes['map']!;
    expect(map.values).toEqual(['world', 'es-provinces', 'es-communities']);
    expect(map.description).toContain('es-provinces: Spain\'s 52 provinces');
    expect(registry.components([]).has('pt-map')).toBe(false);
    // The frame names the plugin of regions too, though it draws nothing itself.
    expect(registry.framePlugins(['maps'])).toEqual(['core', 'map-spain', 'maps']);
    expect(registry.framePlugins([])).toEqual(['core', 'map-spain']);
    expect(shipped.framePlugins([])).toEqual(['core']);
  });

  it('let a page use a map of regions only where its plugin is installed', () => {
    const ctx = (plugins: PluginRegistry): ValidationContext => ({
      datasets: new Map([['by_province', { columns: [{ name: 'province', type: 'String' }, { name: 'revenue', type: 'UInt64' }], parameters: [] }]]),
      components: plugins.components(['maps']),
    });
    const html = '<section data-block="Map"><pt-map data="by_province" region="province" value="revenue" map="es-provinces"></pt-map></section>';
    const page = { ...sampleDashboard(), html, data: { by_province: { dataset: 'by_province' } } };
    const shipped = PluginRegistry.load(resolve('plugins'), () => undefined);
    expect(validateDashboard(page, ctx(shipped)).errors).toEqual([expect.stringContaining('pt-map map="es-provinces" must be one of: world.')]);
    expect(validateDashboard(page, ctx(registry)).errors).toEqual([]);
  });

  it('are served by the name the manifest gives them, and nothing else is', async () => {
    const app = new Hono();
    staticRoutes(app, registry);
    const world = await app.request('http://localhost/plugin-files/maps/world?v=abc');
    expect(world.status).toBe(200);
    expect(world.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(world.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(((await world.json()) as { type: string }).type).toBe('Topology');
    for (const path of ['/plugin-files/maps/geo', '/plugin-files/maps/index', '/plugin-files/core/world', '/plugin-files/nobody/world', '/plugin-files/maps/es-provinces']) {
      expect((await app.request(`http://localhost${path}`)).status).toBe(404);
    }
    expect((await app.request('http://localhost/plugin-files/map-spain/es-provinces')).status).toBe(200);
  });

  it('are listed in the frame’s page with their versions, only for the plugins it names', async () => {
    const app = new Hono();
    staticRoutes(app, registry);
    const bootOf = async (path: string) => {
      const html = await (await app.request(`http://localhost${path}`)).text();
      return JSON.parse(/<script type="application\/json" id="pt-boot">(.*?)<\/script>/s.exec(html)![1]!) as { files: { name: string; src: string; v: string }[]; scripts: { src: string }[] };
    };
    const boot = await bootOf('/frame?plugins=maps,map-spain');
    expect(boot.files.map((f) => [f.name, f.src])).toEqual([
      ['world', '/plugin-files/maps/world'],
      ['es-provinces', '/plugin-files/map-spain/es-provinces'],
      ['es-communities', '/plugin-files/map-spain/es-communities'],
    ]);
    expect(boot.files.every((f) => /^[\w-]{16}$/.test(f.v))).toBe(true);
    // A plugin of files has no script of its own.
    expect(boot.scripts.map((s) => s.src)).toEqual(['/static/frame/frame.js', '/plugins/core/index.js', '/plugins/maps/index.js']);
    expect((await bootOf('/frame?plugins=funnel')).files).toEqual([]);
  });

  it('are fetched by the server’s browser only for the plugins its page names', () => {
    expect(askedDataFile({ src: '/plugin-files/map-spain/es-provinces', v: 'abc' }, ['core', 'maps', 'map-spain'])).toBe('/plugin-files/map-spain/es-provinces?v=abc');
    expect(askedDataFile({ src: '/plugin-files/map-spain/es-provinces', v: 'abc' }, ['core', 'maps'])).toBeNull();
    expect(askedDataFile({ src: '/plugins/maps/geo/world.json', v: 'abc' }, ['maps'])).toBeNull();
    expect(askedDataFile({ src: '/plugin-files/maps/world', v: '../x' }, ['maps'])).toBeNull();
    expect(askedDataFile('/plugin-files/maps/world', ['maps'])).toBeNull();
  });

  it('are what a plugin adds, in the gallery and the plugins page', () => {
    const spain = registry.get('map-spain')!;
    expect(addsOf(spain)).toEqual(['files']);
    expect(addsOf(registry.get('maps')!)).toEqual(['components', 'files']);
  });
});
