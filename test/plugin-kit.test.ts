import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { componentGuide } from '../src/plugin-contract.js';
import { checkPlugin, newPlugin, previewPlugin } from '../src/plugin-kit.js';
import { parseManifest, PLATFORM_CONTRACT, PluginRegistry } from '../src/plugins.js';
import { contractLabel, contractOf, newerThanPlatform, PLATFORM_CONTRACT_LABEL, PLATFORM_CONTRACT_MINOR } from '../src/shared/contract.js';
import { createPageRenderer } from '../src/render.js';

/** The plugin kit: a plugin to start from, a check that draws its examples, and a preview of them. */

const PLUGINS = resolve('plugins');
let dir = '';
let browser = false;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'plugin-kit-'));
  const probe = createPageRenderer(PluginRegistry.load(PLUGINS, () => undefined));
  browser = await probe.available();
  await probe.close();
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('a new plugin', () => {
  it('is a working folder: manifest, code, sample data and a README with the contract', () => {
    const files = newPlugin({ name: 'acme-charts', dir });
    expect(files.map((f) => f.split(/[\\/]/).pop())).toEqual(['plugin.json', 'index.js', 'sample-data.json', 'README.md']);
    const manifest = JSON.parse(readFileSync(join(dir, 'acme-charts', 'plugin.json'), 'utf8'));
    expect(manifest).toMatchObject({ name: 'acme-charts', platform: PLATFORM_CONTRACT, components: [{ tag: 'pt-acme-charts-meter' }] });
    expect('manifest' in parseManifest(manifest)).toBe(true);
    expect(readFileSync(join(dir, 'acme-charts', 'README.md'), 'utf8')).toContain('platform.defineComponent');
    expect(() => newPlugin({ name: 'acme-charts', dir })).toThrow(/already exists/);
    expect(() => newPlugin({ name: 'Acme Charts', dir })).toThrow(/lowercase letters/);
  });

  it('says what the server would refuse in a manifest', () => {
    const manifest = JSON.parse(readFileSync(join(dir, 'acme-charts', 'plugin.json'), 'utf8'));
    expect(parseManifest({ ...manifest, platform: PLATFORM_CONTRACT + 1 })).toEqual({ problems: [expect.stringContaining(`written for version ${PLATFORM_CONTRACT + 1} of the platform's contract`)] });
    expect(parseManifest({ ...manifest, components: [{ ...manifest.components[0], tag: 'pt-x-meter' }] })).toEqual({
      problems: [expect.stringMatching(/pt-x- are for teams' own components/)],
    });
    expect('problems' in parseManifest({ name: 'x' })).toBe(true);
  });

  it('names the contract as a whole number or major.minor, and refuses a newer minor before reading fields it may not know', () => {
    const manifest = JSON.parse(readFileSync(join(dir, 'acme-charts', 'plugin.json'), 'utf8'));
    expect('manifest' in parseManifest({ ...manifest, platform: `${PLATFORM_CONTRACT}.${PLATFORM_CONTRACT_MINOR}` })).toBe(true);
    const next = `${PLATFORM_CONTRACT}.${PLATFORM_CONTRACT_MINOR + 1}`;
    // A field this server does not know yet: the plugin is told to update the platform, not that the field is wrong.
    expect(parseManifest({ ...manifest, platform: next, arrives_later: true })).toEqual({
      problems: [`it was written for version ${next} of the platform's contract, and this server knows up to ${PLATFORM_CONTRACT_LABEL}: update the platform`],
    });
    // 3.10 as a number would be 3.1: a minor is written in quotes.
    expect(parseManifest({ ...manifest, platform: 3.5 })).toEqual({ problems: [expect.stringMatching(/platform/)] });
    expect(parseManifest({ ...manifest, platform: 'three' })).toEqual({ problems: [expect.stringMatching(/major\.minor in quotes/)] });
  });

  it('takes the figures a component writes from contract 3.1', () => {
    const manifest = JSON.parse(readFileSync(join(dir, 'acme-charts', 'plugin.json'), 'utf8'));
    const withFigures = (platform: number | string, figures: object) => ({ ...manifest, platform, components: [{ ...manifest.components[0], figures }] });
    expect('manifest' in parseManifest(withFigures('3.1', { writes: "each team's score", per_row: true }))).toBe(true);
    expect(parseManifest(withFigures(3, { card: true }))).toEqual({ problems: ['the figures a component writes came with version 3.1 of the platform\'s contract: say "platform": "3.1"'] });
    expect(parseManifest(withFigures('3.1', { per_row: true }))).toEqual({ problems: [expect.stringMatching(/say what they are in figures.writes/)] });
    expect('problems' in parseManifest(withFigures('3.1', { writes: 'x', lots: true }))).toBe(true);
  });

  it('reads and compares contract versions', () => {
    expect(contractOf(undefined)).toEqual({ major: 1, minor: 0 });
    expect(contractOf(3)).toEqual({ major: 3, minor: 0 });
    expect(contractOf('3.10')).toEqual({ major: 3, minor: 10 });
    expect([contractOf(3.5), contractOf('3.'), contractOf('03'), contractOf(0)]).toEqual([null, null, null, null]);
    expect(contractLabel({ major: 3, minor: 0 })).toBe('3');
    expect(contractLabel({ major: 3, minor: 3 })).toBe('3.3');
    expect(newerThanPlatform({ major: PLATFORM_CONTRACT, minor: PLATFORM_CONTRACT_MINOR })).toBe(false);
    expect(newerThanPlatform({ major: PLATFORM_CONTRACT, minor: PLATFORM_CONTRACT_MINOR + 1 })).toBe(true);
    expect(newerThanPlatform({ major: PLATFORM_CONTRACT - 1, minor: 99 })).toBe(false);
  });
});

describe('checking a plugin', () => {
  it('refuses a folder that is not one, and a manifest with problems, before drawing anything', async () => {
    expect(await checkPlugin({ dir: join(dir, 'nothing'), pluginsDir: PLUGINS })).toMatchObject({ ok: false, lines: [expect.stringMatching(/No plugin.json/)] });
    newPlugin({ name: 'too-new', dir });
    const file = join(dir, 'too-new', 'plugin.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), platform: 99 }));
    const result = await checkPlugin({ dir: join(dir, 'too-new'), pluginsDir: PLUGINS });
    expect(result.ok).toBe(false);
    expect(result.lines.join('\n')).toMatch(/version 99 of the platform's contract/);
  });

  it('reads its folder as the server will, and checks it against the installed plugins too', async () => {
    newPlugin({ name: 'flat-kit', dir });
    const file = join(dir, 'flat-kit', 'plugin.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), server: 'server.js', formats: [{ id: 'flat', title: 'Flat', extension: 'flat', contentType: 'text/plain' }] }));
    writeFileSync(join(dir, 'flat-kit', 'server.js'), 'export const formats = { flat: { write: () => "" } };');
    const flat = await checkPlugin({ dir: join(dir, 'flat-kit'), pluginsDir: PLUGINS });
    expect(flat.ok).toBe(false);
    expect(flat.lines.join('\n')).toMatch(/server file server.js must be in a folder of its own/);

    // A plugin installed from a gallery already has its tag: the server would skip the one being written.
    newPlugin({ name: 'taken-kit', dir });
    const installed = join(dir, 'installed');
    mkdirSync(join(installed, 'other'), { recursive: true });
    const tag = 'pt-taken-kit-meter';
    writeFileSync(
      join(installed, 'other', 'plugin.json'),
      JSON.stringify({ name: 'other', version: '1.0.0', title: 'Other', description: 'Other.', entry: 'index.js', components: [{ tag, title: 'M', description: 'M.', attributes: {}, example: `<${tag}></${tag}>` }] }),
    );
    writeFileSync(join(installed, 'other', 'index.js'), '');
    const taken = await checkPlugin({ dir: join(dir, 'taken-kit'), pluginsDir: PLUGINS, installedDir: installed });
    expect(taken.ok).toBe(false);
    expect(taken.lines).toContain(`✗ The component ${tag} is the plugin "other"'s.`);
  });

  it('draws every example with the sample data, light and dark and at a phone’s width, and says what failed', async (ctx) => {
    if (!browser) ctx.skip();
    const good = await checkPlugin({ dir: join(dir, 'acme-charts'), pluginsDir: PLUGINS });
    expect(good).toMatchObject({ ok: true });
    expect(good.lines.filter((l) => l.startsWith('✓'))).toEqual([
      expect.stringMatching(/pt-acme-charts-meter \(light\): drawn/),
      expect.stringMatching(/pt-acme-charts-meter \(dark\): drawn/),
      // At a phone's width too, where a component has least room.
      expect.stringMatching(/pt-acme-charts-meter \(phone\): drawn, \d{3}×/),
    ]);
    // The example names a column the sample data does not have: the component says so, and the check fails.
    newPlugin({ name: 'broken', dir });
    const file = join(dir, 'broken', 'plugin.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.components[0].example = manifest.components[0].example.replace('value="done"', 'value="nope"');
    writeFileSync(file, JSON.stringify(manifest));
    const bad = await checkPlugin({ dir: join(dir, 'broken'), pluginsDir: PLUGINS });
    expect(bad.ok).toBe(false);
    expect(bad.lines).toContain('✗ pt-broken-meter (light): value: "nope" is not a column of the data.');
  }, 120_000);
});

describe('the contract', () => {
  it('is written out in docs/plugins.md as the assistant and the kit read it', () => {
    const docs = readFileSync(resolve('docs/plugins.md'), 'utf8');
    // Every line of the guide that says what a component gets or how it is written.
    for (const line of componentGuide().split('\n').filter((l) => l.startsWith('- '))) expect(docs, line).toContain(line);
  });
});

describe('previewing a plugin', () => {
  it('serves a page that draws its examples in the real frame, with the plugin’s own script', async () => {
    // A free port, so tests of two checkouts at once never meet.
    const preview = await previewPlugin({ dir: join(dir, 'acme-charts'), pluginsDir: PLUGINS, port: 0 });
    expect(preview.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(preview.url).not.toBe('http://127.0.0.1:0');
    try {
      const page = await (await fetch(`${preview.url}/`)).text();
      expect(page).toContain('Plugin preview');
      const state = await (await fetch(`${preview.url}/state.json`)).json();
      expect(state).toMatchObject({ name: 'acme-charts', components: [{ tag: 'pt-acme-charts-meter' }], data: { progress: { rows: [['North', 31], ['South', 26]] } } });
      const frame = await (await fetch(`${preview.url}/frame?plugins=core,acme-charts`)).text();
      expect(frame).toContain('/plugins/acme-charts/index.js');
      const code = await fetch(`${preview.url}/plugins/acme-charts/index.js`);
      expect(code.status).toBe(200);
    } finally {
      preview.close();
    }
  });
});
