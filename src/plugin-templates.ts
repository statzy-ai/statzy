import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { Principal } from './auth.js';
import { importBundle, readBundle, type Bundle, type BundleFile } from './dashboards/bundle.js';
import { layoutOf } from './dashboards/layout.js';
import { Dashboards, type PlatformServices } from './dashboards/service.js';
import type { Db } from './db.js';
import { isUserError, UserError } from './errors.js';
import { parseCsv } from './files/reading.js';
import { importGuide, type GuideImport } from './guides.js';
import { filesConnection, importTable, TABLE_NAME } from './files/import.js';
import { log } from './log.js';
import { partTexts, pluginTexts, type Plugin, type PluginRegistry, type TemplateSpec } from './plugins.js';
import { sampleDatasets } from './files/sample.js';
import type { PluginGuide, PluginTemplate, TemplateTried } from './shared/api/templates.js';
import { cleanGuidePath, parseSkillFile, SKILL_FILE } from './shared/skill.js';

/**
 * Template packs: plugins that bring dashboards to start from, sample data to try them with, and guides for
 * the assistant, for a line of work (a support desk, a sales pipeline). A template's dashboard is a bundle,
 * the format of dashboards as files (dashboards/bundle.ts), kept in a folder of the plugin; its sample is a
 * folder of CSV files, one per table.
 *
 * Tried on its sample, a template imports those tables into the team's files (their dates moved so that the
 * last day is today) and the bundle on them, as anything imported: datasets saved, the dashboard a draft. With
 * the team's own data, the assistant rebuilds it (get_plugin_template), as it does a template another team
 * shared. Guides go into the team's guides when a lead adds them.
 *
 * A template's tables and datasets are named sample_<plugin>_… (sample_support_desk_tickets), so that trying
 * one never replaces anything of the team's own, nor another plugin's sample.
 */

/** Tables a template's sample brings at most, and their bytes together. */
const MAX_SAMPLE_TABLES = 10;
const MAX_SAMPLE_BYTES = 5 * 1024 * 1024;
/** Names of the platform's own sample (src/files/sample.ts), which a plugin's never takes. */
const PLATFORM_SAMPLE = new Set(['sample_orders', 'sample_web_traffic', ...sampleDatasets().map((d) => d.name)]);

/** The plugins a team enabled (built-in ones are on for every team). */
export async function enabledPlugins(db: Db, teamId: string): Promise<string[]> {
  return (await db.query<{ plugin: string }>('SELECT plugin FROM team_plugins WHERE team_id = $1', [teamId])).map((r) => r.plugin);
}

/** What a plugin's tables and datasets of sample data start with: sample_support_desk_ for support-desk. */
export function samplePrefix(plugin: string): string {
  return `sample_${plugin.replace(/-/g, '_')}_`;
}

interface SampleTable {
  name: string;
  /** Its file, by its path in the plugin. */
  file: string;
  header: string[];
  rows: string[][];
}

/** A template as read from its plugin's folder. */
export interface ReadTemplate {
  plugin: Plugin;
  spec: TemplateSpec;
  bundle: Bundle;
  tables: SampleTable[];
  /** Component tags its page uses. */
  tags: string[];
}

/** The files under a folder of a plugin, by their path in that folder. */
function filesUnder(plugin: Plugin, folder: string): BundleFile[] {
  const root = resolve(plugin.dir, folder);
  if (!root.startsWith(plugin.dir + sep) || !existsSync(root)) return [];
  const out: BundleFile[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith('.')) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push({ path: relative(root, full).split(sep).join('/'), data: readFileSync(full) });
    }
  };
  walk(root);
  return out;
}

const broken = (plugin: string, id: string, why: string) =>
  new UserError(`The template "${id}" of the plugin "${plugin}" cannot be used: ${why}`, 'invalid', 'template.broken', { p1: id, p2: plugin, p3: why });

/** Component tags a page's blocks use. */
const tagsIn = (html: string) => [...new Set([...html.matchAll(/<(pt-[a-z][a-z0-9-]*)/gi)].map((m) => m[1]!.toLowerCase()))].sort();

/**
 * One template of a plugin, read and checked: its bundle, its sample's tables (named sample_<plugin>_…) and
 * datasets that read them. Throws template.broken with what is wrong.
 */
export function readTemplate(plugin: Plugin, spec: TemplateSpec): ReadTemplate {
  const fail = (why: string) => broken(plugin.name, spec.id, why);
  let bundle: Bundle;
  try {
    bundle = readBundle(filesUnder(plugin, spec.dashboard));
  } catch (err) {
    throw fail(err instanceof Error ? err.message : String(err));
  }
  if (bundle.page) throw fail('its dashboard is a page made outside the platform; a template is drawn with blocks.');
  if (bundle.components.length) throw fail(`its dashboard carries a team's own components (${bundle.components.map((c) => c.tag).join(', ')}): give them to the plugin as its components.`);
  if (bundle.manifest.connections.length > 1) throw fail('its datasets run on more than one connection.');

  const prefix = samplePrefix(plugin.name);
  const tables: SampleTable[] = [];
  if (spec.sample) {
    const csv = filesUnder(plugin, spec.sample).filter((f) => f.path.toLowerCase().endsWith('.csv') && !f.path.includes('/'));
    if (!csv.length) throw fail(`its sample folder ${spec.sample} has no CSV files.`);
    if (csv.length > MAX_SAMPLE_TABLES) throw fail(`its sample has more than ${MAX_SAMPLE_TABLES} tables.`);
    if (csv.reduce((n, f) => n + f.data.length, 0) > MAX_SAMPLE_BYTES) throw fail(`its sample is larger than ${MAX_SAMPLE_BYTES / 1024 / 1024} MB.`);
    for (const f of csv) {
      const name = f.path.slice(0, -'.csv'.length);
      if (!TABLE_NAME.test(name) || !name.startsWith(prefix) || PLATFORM_SAMPLE.has(name)) {
        throw fail(`its sample's file ${f.path} must be named as its table, starting with ${prefix} (lowercase letters, digits and underscores).`);
      }
      let rows: string[][];
      try {
        rows = parseCsv(f.data.toString('utf8').replace(/^﻿/, '')).rows.filter((r) => r.some((cell) => cell !== ''));
      } catch (err) {
        throw fail(`${f.path}: ${err instanceof Error ? err.message : err}`);
      }
      const [header, ...body] = rows;
      if (!header || !body.length) throw fail(`${f.path} needs a header and at least one row.`);
      tables.push({ name, file: `${spec.sample}/${f.path}`, header, rows: body });
    }
    // The sample is read from the team's imported files: its datasets run there.
    const kind = bundle.manifest.connections[0]?.kind;
    if (kind !== undefined && kind !== 'files') throw fail(`with sample data, its datasets read the sample's tables, on a connection of kind files (not ${kind}).`);
  }
  for (const d of bundle.datasets) {
    if (!d.name.startsWith(prefix) || PLATFORM_SAMPLE.has(d.name)) throw fail(`its dataset ${d.name} must be named starting with ${prefix}, as everything of its sample.`);
  }
  return { plugin, spec, bundle, tables, tags: tagsIn(bundle.doc.html) };
}

/** Templates read once per plugin as loaded: the folders do not change while the server runs. */
const READ = new WeakMap<Plugin, Map<string, ReadTemplate | UserError>>();

function cachedTemplate(plugin: Plugin, spec: TemplateSpec): ReadTemplate | UserError {
  let byId = READ.get(plugin);
  if (!byId) READ.set(plugin, (byId = new Map()));
  let read = byId.get(spec.id);
  if (!read) {
    try {
      read = readTemplate(plugin, spec);
    } catch (err) {
      read = isUserError(err) ? err : broken(plugin.name, spec.id, String(err));
      log.warn('plugins', read.message);
    }
    byId.set(spec.id, read);
  }
  return read;
}

/** Whether a team may use a template: one that draws its plugin's own components needs the plugin enabled for the team. */
function usable(t: ReadTemplate, enabled: ReadonlySet<string>): boolean {
  if (t.plugin.builtin || enabled.has(t.plugin.name)) return true;
  const own = new Set(t.plugin.components.map((c) => c.tag));
  return !t.tags.some((tag) => own.has(tag));
}

/** The templates of every plugin a team may use, read; broken ones left out (the server's log says why). */
function usableTemplates(registry: PluginRegistry, enabled: Iterable<string>): ReadTemplate[] {
  const on = new Set(enabled);
  return registry.list().flatMap((p) =>
    p.templates.flatMap((spec) => {
      const t = cachedTemplate(p, spec);
      return t instanceof UserError || !usable(t, on) ? [] : [t];
    }),
  );
}

/** The templates plugins offer a team, as the creation wizard lists them. */
export function offeredTemplates(registry: PluginRegistry, enabled: Iterable<string>): PluginTemplate[] {
  return usableTemplates(registry, enabled).map((t) => {
    const plugin = pluginTexts(t.plugin);
    const texts = partTexts<'title' | 'description' | 'good_for'>(t.plugin, 'templates', t.spec.id);
    return {
      plugin: t.plugin.name,
      plugin_title: t.plugin.title,
      ...(Object.keys(plugin).length ? { plugin_texts: Object.fromEntries(Object.entries(plugin).flatMap(([lang, x]) => (x.title ? [[lang, { title: x.title }]] : []))) } : {}),
      id: t.spec.id,
      title: t.spec.title,
      description: t.spec.description,
      good_for: t.spec.good_for,
      ...(Object.keys(texts).length ? { texts } : {}),
      sample: t.tables.length > 0,
      tables: t.tables.map((x) => x.name),
      layout: layoutOf(t.bundle.doc.html, Array.isArray(t.bundle.doc['tabs']) ? (t.bundle.doc['tabs'] as { id: string }[]) : undefined, (tag) => registry.componentKind(tag)),
    };
  });
}

/** One template a team may use; template.not_found otherwise. */
export function usableTemplate(registry: PluginRegistry, enabled: Iterable<string>, plugin: string, id: string): ReadTemplate {
  const found = usableTemplates(registry, enabled).find((t) => t.plugin.name === plugin && t.spec.id === id);
  if (!found) throw new UserError(`There is no template "${id}" of the plugin "${plugin}" for this team.`, 'not_found', 'template.not_found', { p1: id, p2: plugin });
  return found;
}

/**
 * A template as the assistant rebuilds it on the team's data: its page, filters and look, and what each data
 * source held in its sample (the dataset's description, its SQL and parameters), as for a template another team
 * shared (get_shared_template).
 */
export function templateForAssistant(registry: PluginRegistry, enabled: Iterable<string>, plugin: string, id: string) {
  const t = usableTemplate(registry, enabled, plugin, id);
  const doc = t.bundle.doc;
  const datasets = new Map(t.bundle.datasets.map((d) => [d.name, d]));
  const sources = (doc['data'] ?? {}) as Record<string, { dataset: string; label?: string }>;
  return {
    plugin,
    id,
    title: t.spec.title,
    good_for: t.spec.good_for,
    doc: {
      title: doc.title,
      ...(doc['description'] ? { description: doc['description'] } : {}),
      ...(doc['filters'] ? { filters: doc['filters'] } : {}),
      ...(doc['tabs'] ? { tabs: doc['tabs'] } : {}),
      ...(doc['look'] ? { look: doc['look'] } : {}),
      // What each data source held in the sample: plan this team's own to match.
      data: Object.fromEntries(
        Object.entries(sources).map(([source, e]) => {
          const ds = datasets.get(e.dataset);
          return [source, { label: e.label ?? source, holds: ds?.description ?? '', sample_sql: ds?.sql ?? '', parameters: ds?.parameters ?? [] }];
        }),
      ),
      html: doc.html,
    },
  };
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})(?=$|[ T])/;
const dayNumber = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 86_400_000;

/** A YYYY-MM-DD at the start of a value moved by some days; the rest (a time) kept. */
function shifted(value: string, days: number): string {
  const m = DAY.exec(value);
  if (!m || !days) return value;
  const moved = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days)).toISOString().slice(0, 10);
  return moved + value.slice(10);
}

/**
 * A sample's tables with their dates moved so that the last day of any of them is today (UTC), as the
 * platform's own sample ends today: a dashboard of the last 30 days shows data whenever it is tried. A column
 * is of dates when every value it has starts with one.
 */
export function shiftSample(tables: readonly SampleTable[], today: Date): { tables: SampleTable[]; days: number } {
  const dated = tables.map((t) => t.header.map((_, i) => t.rows.some((r) => (r[i] ?? '') !== '') && t.rows.every((r) => (r[i] ?? '') === '' || DAY.test(r[i]!))));
  let last = -Infinity;
  for (const [n, t] of tables.entries()) {
    for (const r of t.rows) {
      for (const [i, on] of dated[n]!.entries()) {
        const m = on ? DAY.exec(r[i] ?? '') : null;
        if (m) last = Math.max(last, dayNumber(Number(m[1]), Number(m[2]), Number(m[3])));
      }
    }
  }
  if (last === -Infinity) return { tables: [...tables], days: 0 };
  const days = Math.round(dayNumber(today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()) - last);
  return {
    days,
    tables: tables.map((t, n) => ({ ...t, rows: t.rows.map((r) => r.map((cell, i) => (dated[n]![i] ? shifted(cell, days) : cell))) })),
  };
}

/**
 * Tries a template on its sample data in the person's team: the sample's tables imported into the team's files
 * (replacing those of an earlier try), then its bundle imported on them: the datasets saved and the dashboard as
 * a draft of the person. A dashboard of that name the person can edit (an earlier try) is kept as it is.
 */
export async function tryTemplate(
  services: PlatformServices,
  who: Principal,
  enabled: Iterable<string>,
  plugin: string,
  id: string,
  today = new Date(),
): Promise<TemplateTried> {
  if (!services.files) throw new UserError('Imported files are not available on this installation.', 'invalid', 'import.unavailable');
  if (who.role === 'viewer') throw new UserError('Viewers cannot try a template on its sample data. Ask an editor or a team lead.', 'forbidden', 'template.viewer');
  const t = usableTemplate(services.plugins, enabled, plugin, id);
  if (!t.tables.length) throw new UserError(`The template "${t.spec.title}" has no sample data: start from it in the creation wizard, with your own data.`, 'invalid', 'template.no_sample', { p1: t.spec.title });

  const { tables, days } = shiftSample(t.tables, today);
  for (const table of tables) {
    await importTable(services.db, services.files, services.pool, who, {
      table: table.name,
      fileName: `${plugin}/${table.file}`,
      header: table.header,
      rows: table.rows,
      commaDecimals: false,
      replace: true,
    });
  }
  const connection = await filesConnection(services.db, services.pool, who.teamId);

  // Its datasets' dates move with the sample's.
  const bundle: Bundle = {
    ...t.bundle,
    datasets: t.bundle.datasets.map((d) => ({ ...d, parameters: d.parameters.map((p) => (p.type === 'date' && typeof p.default === 'string' ? { ...p, default: shifted(p.default, days) } : p)) })),
  };
  // An earlier try the person can edit is kept; a dashboard of that name they cannot is someone else's, so it goes under another.
  const boards = new Dashboards(services, who);
  const target = await boards.importTarget(bundle.manifest.name);
  const name = target.exists && !target.editable ? await boards.freeName(bundle.manifest.name) : bundle.manifest.name;
  const from = bundle.manifest.connections[0]?.name;
  const imported = await importBundle(services, who, bundle, { name, connections: from ? { [from]: connection } : {}, via: 'template', keep: true });
  return { ...imported, tables: tables.map((x) => x.name), shifted_days: days };
}

/** The guides plugins offer, read from their folders: each SKILL.md's name and description. */
function pluginGuideFolders(registry: PluginRegistry): { plugin: Plugin; folder: string; name: string; description: string }[] {
  return registry.list().flatMap((p) =>
    p.guides.flatMap((folder) => {
      const file = resolve(p.dir, folder, SKILL_FILE);
      if (!file.startsWith(p.dir + sep) || !existsSync(file)) return [];
      const skill = parseSkillFile(readFileSync(file, 'utf8'));
      // Agent Skills name a skill after its folder when its SKILL.md does not.
      return [{ plugin: p, folder, name: skill.name || folder.split('/').at(-1)!, description: skill.description }];
    }),
  );
}

/** The guides plugins offer a team, and whether the team has one of that name already. */
export function offeredGuides(registry: PluginRegistry, teamGuides: ReadonlySet<string>): PluginGuide[] {
  return pluginGuideFolders(registry).map((g) => {
    const texts = pluginTexts(g.plugin);
    const titles = Object.fromEntries(Object.entries(texts).flatMap(([lang, x]) => (x.title ? [[lang, { title: x.title }]] : [])));
    return {
      plugin: g.plugin.name,
      plugin_title: g.plugin.title,
      ...(Object.keys(titles).length ? { plugin_texts: titles } : {}),
      folder: g.folder,
      name: g.name,
      description: g.description,
      added: teamGuides.has(g.name),
    };
  });
}

/** Adds a plugin's guide to a team's guides, as its skill folder would be imported (never over one the team has). */
export async function addPluginGuide(services: Pick<PlatformServices, 'db' | 'plugins'>, input: { teamId: string; userId: string; plugin: string; folder: string }): Promise<GuideImport> {
  const p = services.plugins.get(input.plugin);
  if (!p || !p.guides.includes(input.folder)) {
    throw new UserError(`The plugin "${input.plugin}" has no guide ${input.folder}.`, 'not_found', 'template.guide_not_found', { p1: input.folder, p2: input.plugin });
  }
  const name = input.folder.split('/').at(-1)!;
  const files = filesUnder(p, input.folder).map((f) => ({ path: cleanGuidePath(`${name}/${f.path}`), text: f.data.toString('utf8') }));
  return importGuide(services.db, { teamId: input.teamId, userId: input.userId, files, replace: false });
}
