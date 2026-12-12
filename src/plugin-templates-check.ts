import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createOrganization, createTeam, createToken, createUser, setMember } from './admin.js';
import { authenticate } from './auth.js';
import { loadConfig } from './config.js';
import { pictureDashboard } from './dashboards/picture.js';
import { Dashboards, type PlatformServices } from './dashboards/service.js';
import { checkGuide } from './guides.js';
import type { Plugin, PluginRegistry } from './plugins.js';
import { readTemplate, tryTemplate, type ReadTemplate } from './plugin-templates.js';
import { createPageRenderer } from './render.js';
import { openRuntime } from './runtime.js';
import { parseSkillFile, SKILL_FILE } from './shared/skill.js';

/**
 * What `plugin check` says of a template pack: each template read as the server reads it (its bundle, its
 * sample, the components its page uses) and each guide's SKILL.md; then each template tried on its sample in a
 * throwaway installation (a database in a folder of its own, deleted after) and its dashboard drawn there, light
 * and dark, as the assistant sees one (view_dashboard): what failed to draw, or drew without data, is said.
 */
export async function checkTemplates(o: {
  plugin: Plugin;
  /** The plugins the check reads with: the platform's built-in ones and this one. */
  registry: PluginRegistry;
  /** The platform's plugins folder, for its built-in plugins. */
  pluginsDir: string;
  pictures?: string | undefined;
  browser?: string | undefined;
}): Promise<{ ok: boolean; lines: string[] }> {
  const { plugin } = o;
  const lines: string[] = [];
  let ok = true;
  const fail = (line: string) => {
    ok = false;
    lines.push(`✗ ${line}`);
  };

  const components = o.registry.components([plugin.name]);
  const read: ReadTemplate[] = [];
  for (const spec of plugin.templates) {
    let t: ReadTemplate;
    try {
      t = readTemplate(plugin, spec);
    } catch (err) {
      fail(`template ${spec.id}: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const unknown = t.tags.filter((tag) => !components.has(tag));
    if (unknown.length) {
      fail(`template ${spec.id}: its page uses ${unknown.join(', ')}, which neither the platform nor this plugin has`);
      continue;
    }
    const rows = t.tables.reduce((n, x) => n + x.rows.length, 0);
    lines.push(
      `✓ template ${spec.id}: ${t.bundle.datasets.length} datasets${t.tables.length ? `, a sample of ${t.tables.length} ${t.tables.length === 1 ? 'table' : 'tables'} (${rows} rows)` : ', no sample'}`,
    );
    read.push(t);
  }
  for (const folder of plugin.guides) {
    try {
      const skill = parseSkillFile(readFileSync(join(plugin.dir, folder, SKILL_FILE), 'utf8'));
      const guide = checkGuide({ ...skill, name: skill.name || basename(folder) });
      lines.push(`✓ guide ${guide.name}: ${guide.body.length} characters of instructions`);
    } catch (err) {
      fail(`guide ${folder}: ${err instanceof Error ? err.message : err}`);
    }
  }

  const sampled = read.filter((t) => t.tables.length);
  if (!ok || !sampled.length) return { ok, lines };
  const drawn = await drawTemplates({ ...o, templates: sampled });
  return { ok: drawn.ok, lines: [...lines, ...drawn.lines] };
}

/** Each template tried on its sample in a throwaway installation, and its dashboard drawn there. */
async function drawTemplates(o: { plugin: Plugin; pluginsDir: string; templates: ReadTemplate[]; pictures?: string | undefined; browser?: string | undefined }) {
  const lines: string[] = [];
  let ok = true;
  const fail = (line: string) => {
    ok = false;
    lines.push(`✗ ${line}`);
  };
  const dir = mkdtempSync(join(tmpdir(), 'statzy-check-'));
  try {
    // Its plugins folder: the platform's built-in plugin and this one, nothing else.
    const plugins = join(dir, 'plugins');
    mkdirSync(plugins);
    const core = join(resolve(o.pluginsDir), 'core');
    if (existsSync(core)) cpSync(core, join(plugins, 'core'), { recursive: true });
    cpSync(o.plugin.dir, join(plugins, o.plugin.name), { recursive: true });
    const rt = await openRuntime(
      loadConfig({ DATA_DIR: join(dir, 'data'), PLUGINS_DIR: plugins, SERVER_PLUGINS: 'none', TIMEZONE: 'UTC', LOCALE: 'en-US', CURRENCY: 'USD', ...(o.browser ? { PDF_BROWSER: o.browser } : {}) }),
    );
    const renderer = createPageRenderer(rt.plugins, { executablePath: o.browser });
    try {
      const services: PlatformServices = { db: rt.db, pool: rt.pool, files: rt.files, plugins: rt.plugins, serverPlugins: rt.serverPlugins, timeZone: 'UTC', currency: 'USD', locale: 'en-US' };
      const org = await createOrganization(rt.db, { name: 'Check' });
      const team = await createTeam(rt.db, { organization: org.slug, name: 'Check' });
      await createUser(rt.db, { email: 'check@example.com', name: 'Check' });
      const teamRef = `${org.slug}/${team.slug}`;
      await setMember(rt.db, { team: teamRef, email: 'check@example.com', role: 'lead' });
      await rt.db.query('INSERT INTO team_plugins (team_id, plugin) VALUES ($1, $2)', [team.id, o.plugin.name]);
      const who = (await authenticate(rt.db, (await createToken(rt.db, { team: teamRef, email: 'check@example.com' })).token))!;
      if (!(await renderer.available())) {
        fail('No browser to draw the templates with: install one with npx playwright install chromium, or name it with --browser.');
        return { ok, lines };
      }
      if (o.pictures) mkdirSync(o.pictures, { recursive: true });
      for (const t of o.templates) {
        const id = t.spec.id;
        let name: string;
        try {
          const tried = await tryTemplate(services, who, [o.plugin.name], o.plugin.name, id);
          for (const d of tried.datasets) if (d.error) fail(`template ${id}: the dataset ${d.name} does not run on the sample: ${d.error.message}`);
          if (tried.dashboard.error) {
            fail(`template ${id}: its dashboard could not be saved: ${tried.dashboard.error.message}`);
            continue;
          }
          name = tried.name;
        } catch (err) {
          fail(`template ${id}: ${err instanceof Error ? err.message : err}`);
          continue;
        }
        for (const theme of ['light', 'dark'] as const) {
          try {
            const picture = await pictureDashboard(new Dashboards(services, who), renderer, { name, theme });
            const problems = picture.summary as {
              components_that_failed?: { message: string }[];
              data_sources_that_failed?: { source: string; error: string }[];
              blocks_without_data?: unknown[];
              wider_than_their_block?: unknown[];
            };
            for (const e of problems.components_that_failed ?? []) fail(`template ${id} (${theme}): ${e.message}`);
            for (const e of problems.data_sources_that_failed ?? []) fail(`template ${id} (${theme}): the data source ${e.source} failed: ${e.error}`);
            if (problems.blocks_without_data?.length) lines.push(`! template ${id} (${theme}): blocks drawn with no data: ${JSON.stringify(problems.blocks_without_data)}`);
            if (problems.wider_than_their_block?.length) lines.push(`! template ${id} (${theme}): wider than its block: ${JSON.stringify(problems.wider_than_their_block)}`);
            if (!problems.components_that_failed?.length && !problems.data_sources_that_failed?.length) lines.push(`✓ template ${id} (${theme}): drawn with its sample`);
            if (o.pictures) picture.images.forEach((image, i) => writeFileSync(join(o.pictures!, `${id}-${theme}${picture.images.length > 1 ? `-${i + 1}` : ''}.jpg`), image));
          } catch (err) {
            fail(`template ${id} (${theme}): ${err instanceof Error ? err.message.split('\n')[0] : err}`);
          }
        }
      }
    } finally {
      await renderer.close();
      await rt.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { ok, lines };
}
