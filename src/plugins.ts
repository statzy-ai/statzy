import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { CONTRACT_TEXT, contractOf, newerContractProblem, newerThanPlatform, PLATFORM_CONTRACT, type ContractVersion } from './shared/contract.js';
import { SQL_DIALECTS } from './shared/sql-dialects.js';
import { ATTRIBUTE_SYNTAXES } from './shared/attribute-syntax.js';
import { DESIGN_SLUG, readTokens, type DesignTokens } from './shared/design.js';

/**
 * Plugins add components to dashboards, design themes, connectors to databases
 * and formats to download data in. Each plugin is a folder with a plugin.json
 * manifest (read by the server: what the component is, which attributes it
 * takes, which data it expects) and, for components, a browser script (run
 * inside the isolated dashboard frame: how it draws). The built-in components
 * use the very same contract, from the "core" plugin.
 *
 * Themes are data only. Connectors and formats are code that runs in the
 * server (the manifest's "server" module): it is loaded only for the plugins
 * whoever runs the server allows (SERVER_PLUGINS), see server-plugins.ts.
 */

export const ATTRIBUTE_TYPES = ['string', 'number', 'boolean', 'enum', 'data', 'column', 'columns', 'format', 'condition', 'drill', 'edit', 'filters', 'tab', 'asset'] as const;

/**
 * What a plugin's data file is, when components of other plugins may draw it: map, a geography (GeoJSON or
 * TopoJSON) the map component draws, of countries or of the regions inside one.
 */
export const FILE_KINDS = ['map'] as const;
export type FileKind = (typeof FILE_KINDS)[number];
/** Past this, a data file is too heavy to hand to every frame that draws it. */
export const MAX_DATA_FILE_BYTES = 8 * 1024 * 1024;

export { PLATFORM_CONTRACT };

const AttributeSpec = z
  .object({
    type: z.enum(ATTRIBUTE_TYPES),
    description: z.string().min(1).max(500),
    required: z.boolean().optional(),
    values: z.array(z.string()).min(1).optional(),
    of: z.string().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    /** A string attribute's small language (formats, lights…), checked when a page is saved. */
    syntax: z.enum(ATTRIBUTE_SYNTAXES).optional(),
    /**
     * Words for people (a title, a label, a note), translated with the page's own texts into each reader's language:
     * words, one text; list, texts separated by commas, as many in each language; keyed, key:Label items separated
     * by commas (more :parts may follow), of which each Label is translated. Never a value the data must match.
     */
    text: z.enum(['words', 'list', 'keyed']).optional(),
    /**
     * An enum of the data files of this kind the team's plugins carry (files with "kind": "map"): its values are
     * their names, worked out for each team, so a map of regions installed later is one more choice.
     */
    files: z.enum(FILE_KINDS).optional(),
  })
  .strict();
export type AttributeSpec = z.infer<typeof AttributeSpec>;

/** What a component mostly shows, for a template's picture in the gallery: key figures, rows (a table, a list, a feed) or anything else. */
export const COMPONENT_KINDS = ['figures', 'table', 'chart'] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export const ComponentSpecSchema = z
  .object({
    tag: z.string().regex(/^pt-[a-z][a-z0-9-]*$/, 'Component tags start with "pt-" and use lowercase letters, digits and hyphens'),
    title: z.string().min(1).max(80),
    description: z.string().min(1).max(1000),
    attributes: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), AttributeSpec),
    example: z.string().min(1).max(2000),
    /** What it mostly shows (COMPONENT_KINDS); a chart when left out. */
    kind: z.enum(COMPONENT_KINDS).optional(),
    /**
     * The figures it writes itself, so that a page is warned when it says them again beside it (contract 3.1):
     * writes, what they are in a few words; per_row, one per row of its data, which a table of the same data
     * source beside it would list again; card, a card of one figure, the usual way a page says one again.
     */
    figures: z
      .object({
        writes: z.string().min(1).max(200).optional(),
        per_row: z.boolean().optional(),
        card: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ComponentSpec = z.infer<typeof ComponentSpecSchema>;

/** A design theme a plugin offers: an organization adds it to its design systems, as a copy it can change. */
const ThemeSpecSchema = z
  .object({
    id: z.string().regex(DESIGN_SLUG, 'Theme ids use lowercase letters, digits and hyphens'),
    name: z.string().min(1).max(80),
    description: z.string().min(1).max(500).optional(),
    tokens: z.record(z.string(), z.unknown()),
  })
  .strict();
export type ThemeSpec = Omit<z.infer<typeof ThemeSpecSchema>, 'tokens'> & { tokens: DesignTokens };

/** The SQL dialects the platform checks: a connector's SQL is read, checked and quoted as one of them. */
export const CONNECTOR_SQL = SQL_DIALECTS;
/**
 * The dialects a plugin's connector may say it speaks. DuckDB's check reads
 * only that a query is one read statement: the platform's own files
 * connector keeps DuckDB from reaching anything else, a plugin's could not.
 */
export const PLUGIN_SQL = ['clickhouse', 'postgres', 'mysql', 'tsql', 'bigquery', 'snowflake'] as const;
/** How a connector's driver takes values: ? in order, $1 $2… in order, :name or @name. */
export const PLACEHOLDERS = ['?', '$1', ':name', '@name'] as const;

/** A kind of database a plugin connects to (its code is in the plugin's server module). */
const ConnectorSpecSchema = z
  .object({
    kind: z.string().regex(/^[a-z][a-z0-9]{1,20}$/, 'Connector kinds use lowercase letters and digits'),
    title: z.string().min(1).max(60),
    description: z.string().min(1).max(500),
    /** Address schemes that pick it: "sqlite" for sqlite:sales.db. */
    schemes: z.array(z.string().regex(/^[a-z][a-z0-9+.-]{1,20}$/)).min(1).max(4),
    /** An address, as the connection form shows it. */
    example: z.string().min(1).max(200),
    /** Whose read-only checks, quoting and placeholders its SQL follows. */
    sql: z.enum(PLUGIN_SQL),
    placeholder: z.enum(PLACEHOLDERS),
    /** For whoever writes SQL for it (the assistant): how it differs from the dialect in "sql". */
    notes: z.string().min(1).max(1000).optional(),
    /** false when it has no user or password (a file). */
    credentials: z.boolean().optional(),
    /** true when every query costs money (BigQuery, Snowflake): the platform's own checks leave it out. */
    billed: z.boolean().optional(),
    /**
     * The port its addresses use when they name none: it reaches a server over
     * the network, at the address's host, so a database agent can reach it too.
     */
    port: z.number().int().min(1).max(65_535).optional(),
  })
  .strict();
export type ConnectorSpec = z.infer<typeof ConnectorSpecSchema>;

/** A file format to download data in (its code is in the plugin's server module). */
const FormatSpecSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/, 'Format ids use lowercase letters, digits and hyphens'),
    title: z.string().min(1).max(60),
    extension: z.string().regex(/^[a-z0-9]{1,8}$/),
    contentType: z.string().regex(/^[a-z]+\/[\w.+-]+(?:; ?charset=[\w-]+)?$/),
  })
  .strict();
export type FormatSpec = z.infer<typeof FormatSpecSchema>;

/** A folder of the plugin, by its path inside it. */
const FOLDER = /^[\w-]+(?:\/[\w-]+)*$/;

/**
 * A dashboard a plugin offers to start from, for a line of work: its page as a bundle (the format of
 * dashboards as files, src/dashboards/bundle.ts) and, optionally, sample data to try it with. Teams try it
 * on the sample, or the assistant rebuilds it on their own data.
 */
const TemplateSpecSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/, 'Template ids use lowercase letters, digits and hyphens'),
    title: z.string().min(1).max(80),
    description: z.string().min(1).max(500),
    /** Whose work it suits, for whoever chooses it and for the assistant that rebuilds it. */
    good_for: z.string().min(1).max(300),
    /** The folder of the plugin that holds its dashboard as a bundle: manifest.json, dashboard.json, datasets/… */
    dashboard: z.string().regex(FOLDER, 'A template\'s dashboard is a folder of the plugin, such as templates/support'),
    /** The folder of its sample data: one CSV file per table, named as the table (sample_<plugin>_tickets.csv). */
    sample: z.string().regex(FOLDER, 'A template\'s sample is a folder of the plugin, such as templates/support/sample').optional(),
  })
  .strict();
export type TemplateSpec = z.infer<typeof TemplateSpecSchema>;

/**
 * A data file a plugin carries for components (a map's geography): JSON its components read with ctx.file(name)
 * when they draw, so a page without them never loads it. Names are the platform's, like component tags: two
 * plugins never have one name.
 */
const FileSpecSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/, 'File names use lowercase letters, digits and hyphens'),
    /** Its path in the plugin's folder. */
    path: z.string().regex(/^[\w-]+(?:\/[\w-]+)*\.json$/, 'A data file is a .json file of the plugin, such as geo/world.json'),
    /** What it is, for components of other plugins that take any file of that kind (FILE_KINDS). */
    kind: z.enum(FILE_KINDS).optional(),
    title: z.string().min(1).max(80),
    /** What it holds, for whoever writes pages (the assistant): for a map, its places and how rows name them. */
    description: z.string().min(1).max(300).optional(),
    /** Where its contents come from and under what terms; a map must say it. */
    license: z.string().min(1).max(300).optional(),
  })
  .strict();
export type FileSpec = z.infer<typeof FileSpecSchema>;

const text = (max: number) => z.string().min(1).max(max).optional();
/** Texts of one language: what people read of the plugin, its connectors, themes and formats (the assistant reads components in English). */
const TranslationSchema = z
  .object({
    title: text(80),
    description: text(1000),
    /** By kind. */
    connectors: z.record(z.string(), z.object({ title: text(60), description: text(500) }).strict()).optional(),
    /** By id. */
    themes: z.record(z.string(), z.object({ name: text(60), description: text(300) }).strict()).optional(),
    /** By id. */
    formats: z.record(z.string(), z.object({ title: text(60) }).strict()).optional(),
    /** By id. */
    templates: z.record(z.string(), z.object({ title: text(80), description: text(500), good_for: text(300) }).strict()).optional(),
    /** By name. */
    files: z.record(z.string(), z.object({ title: text(80) }).strict()).optional(),
  })
  .strict();
export type Translation = z.infer<typeof TranslationSchema>;
/** Texts people read, by language (the manifest's own are English): { es: { title, description } }. */
export type Texts<K extends string> = Record<string, Partial<Record<K, string>>>;

const Manifest = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
    version: z.string().min(1).max(40),
    title: z.string().min(1).max(80),
    description: z.string().min(1).max(1000),
    /** The browser script that draws its components. */
    entry: z.string().regex(/^[\w./-]+\.js$/).optional(),
    /** The server module with its connectors and formats: an ES module. */
    server: z.string().regex(/^[\w./-]+\.m?js$/).optional(),
    /** The contract version it was written for (PLATFORM_CONTRACT): 3, or "3.1" with a minor; 1 when left out. */
    platform: z.union([z.number().int().min(1), z.string().regex(CONTRACT_TEXT, 'Write the contract as a whole number (3) or as major.minor in quotes ("3.1")')]).optional(),
    components: z.array(ComponentSpecSchema).default([]),
    themes: z.array(ThemeSpecSchema).max(20).default([]),
    connectors: z.array(ConnectorSpecSchema).max(10).default([]),
    formats: z.array(FormatSpecSchema).max(10).default([]),
    /** Dashboards to start from, with sample data (contract 2). */
    templates: z.array(TemplateSpecSchema).max(10).default([]),
    /** Guides for the assistant, as skill folders a team lead adds to the team's guides (contract 2): their paths. */
    guides: z.array(z.string().regex(FOLDER, 'A guide is a folder of the plugin, such as guides/support-metrics')).max(10).default([]),
    /** Data files its components read when they draw (contract 3): a map's geography. */
    files: z.array(FileSpecSchema).max(50).default([]),
    /**
     * What people read in other languages, by language code ("es"). The
     * manifest's own texts are English, and the assistant always reads them.
     */
    translations: z.record(z.string().regex(/^[a-z]{2}$/, 'Translations are by language code, such as es'), TranslationSchema).optional(),
  })
  .strict();
type ManifestData = z.infer<typeof Manifest>;

/** The texts of a plugin's own title and description, by language. */
export function pluginTexts(p: Pick<ManifestData, 'translations'>): Texts<'title' | 'description'> {
  return Object.fromEntries(Object.entries(p.translations ?? {}).flatMap(([lang, t]) => (t.title || t.description ? [[lang, { ...(t.title ? { title: t.title } : {}), ...(t.description ? { description: t.description } : {}) }]] : [])));
}

/** The texts of one part of a plugin (a connector, a theme, a format), by language. */
export function partTexts<K extends string>(p: Pick<ManifestData, 'translations'>, part: 'connectors' | 'themes' | 'formats' | 'templates' | 'files', id: string): Texts<K> {
  return Object.fromEntries(
    Object.entries(p.translations ?? {}).flatMap(([lang, t]) => {
      const found = (t[part] as Record<string, Partial<Record<K, string>>> | undefined)?.[id];
      return found && Object.keys(found).length ? [[lang, found]] : [];
    }),
  );
}

export interface Plugin extends Omit<ManifestData, 'themes'> {
  themes: ThemeSpec[];
  dir: string;
  /** Built-in plugins are enabled for every team. */
  builtin: boolean;
  /** Where it comes from: the platform's plugins folder, or installed from a gallery (plugin-gallery.ts). */
  source?: 'shipped' | 'installed' | undefined;
}

/** Kinds of connection and address schemes the platform has itself. */
const OWN_KINDS = new Set(['clickhouse', 'postgres', 'mysql', 'files']);
const OWN_SCHEMES = new Set(['http', 'https', 'postgres', 'postgresql', 'mysql', 'mariadb']);
/** Formats the platform has itself. */
const OWN_FORMATS = new Set(['csv', 'pdf']);

export const BUILTIN_PLUGINS = new Set(['core']);
const GENERIC_COMPONENT_ATTRIBUTES = new Set(['class', 'style', 'data-if', 'data-if-off']);

/** What is wrong with one component's attributes, beyond their shape: reserved names, enums without values, columns of no data source. */
export function componentProblems(c: ComponentSpec): string[] {
  const problems: string[] = [];
  for (const [name, spec] of Object.entries(c.attributes)) {
    if (GENERIC_COMPONENT_ATTRIBUTES.has(name)) problems.push(`${c.tag}: "${name}" is reserved`);
    if (spec.type === 'enum' && !spec.values && !spec.files) problems.push(`${c.tag}.${name}: enum needs "values"`);
    if (spec.files && spec.type !== 'enum') problems.push(`${c.tag}.${name}: only an enum takes its values from "files"`);
    if (spec.files && spec.values) problems.push(`${c.tag}.${name}: an enum of "files" has no "values" of its own: they are the names of the files`);
    if (spec.syntax && spec.type !== 'string') problems.push(`${c.tag}.${name}: only a string attribute has a "syntax"`);
    if (spec.text && spec.type !== 'string') problems.push(`${c.tag}.${name}: only a string attribute is "text"`);
    if (spec.text && spec.syntax) problems.push(`${c.tag}.${name}: an attribute with a "syntax" is not "text": it is written for the platform, not for people`);
    if (spec.syntax && spec.of !== undefined && c.attributes[spec.of]?.type !== 'data') problems.push(`${c.tag}.${name}: "of" must name a "data" attribute`);
    if (spec.type === 'column' || spec.type === 'columns' || spec.type === 'condition') {
      const source = spec.of ? c.attributes[spec.of] : undefined;
      if (!source || source.type !== 'data') problems.push(`${c.tag}.${name}: "of" must name a "data" attribute`);
    }
  }
  // where, money formats, filters and edit read the source named data: a component reading another one would draw it unfiltered.
  if (Object.values(c.attributes).some((a) => a.type === 'data') && c.attributes['data']?.type !== 'data') {
    problems.push(`${c.tag}: a component that reads data names its main source "data" (where, formats, filters and edit read that one)`);
  }
  return problems;
}

/** What is wrong with a manifest beyond its shape; empty when the plugin can load. */
export function manifestProblems(plugin: ManifestData): string[] {
  const problems = plugin.components.flatMap(componentProblems);
  // The schema took a whole number or major.minor.
  const contract: ContractVersion = contractOf(plugin.platform) ?? { major: 1, minor: 0 };
  if (!plugin.components.length && !plugin.themes.length && !plugin.connectors.length && !plugin.formats.length && !plugin.templates.length && !plugin.guides.length && !plugin.files.length) {
    problems.push('it adds nothing: give it components, themes, connectors, formats, templates, guides or files');
  }
  if ((plugin.files.length || plugin.components.some((c) => Object.values(c.attributes).some((a) => a.files))) && contract.major < 3) {
    problems.push('data files came with version 3 of the platform\'s contract: say "platform": 3');
  }
  for (const f of plugin.files) if (f.kind === 'map' && !f.license) problems.push(`file ${f.name}: a map says where its shapes come from and under what terms, in "license"`);
  // A server that does not know templates and guides must say to update, not that the manifest is wrong.
  if ((plugin.templates.length || plugin.guides.length) && contract.major < 2) {
    problems.push('templates and guides came with version 2 of the platform\'s contract: say "platform": 2');
  }
  if (plugin.components.some((c) => Object.values(c.attributes).some((a) => a.text)) && contract.major < 2) {
    problems.push('attributes that are "text" came with version 2 of the platform\'s contract: say "platform": 2');
  }
  if (plugin.components.length && !plugin.entry) problems.push('its components need an "entry": the script that draws them');
  if ((plugin.connectors.length || plugin.formats.length) && !plugin.server) problems.push('its connectors and formats need a "server" module');
  for (const t of plugin.themes) {
    const read = readTokens(t.tokens);
    if ('problem' in read) problems.push(`theme ${t.id}: ${read.problem.message}`);
  }
  for (const c of plugin.connectors) {
    if (OWN_KINDS.has(c.kind)) problems.push(`connector ${c.kind}: the platform has that kind itself`);
    for (const scheme of c.schemes) if (OWN_SCHEMES.has(scheme)) problems.push(`connector ${c.kind}: the scheme ${scheme} is the platform's`);
  }
  for (const f of plugin.formats) if (OWN_FORMATS.has(f.id)) problems.push(`format ${f.id}: the platform has that format itself`);
  const twice = (list: string[]) => list.filter((x, i) => list.indexOf(x) !== i);
  for (const id of twice(plugin.themes.map((t) => t.id))) problems.push(`theme ${id} is there twice`);
  for (const id of twice(plugin.formats.map((f) => f.id))) problems.push(`format ${id} is there twice`);
  for (const id of twice(plugin.connectors.map((c) => c.kind))) problems.push(`connector ${id} is there twice`);
  for (const id of twice(plugin.templates.map((t) => t.id))) problems.push(`template ${id} is there twice`);
  for (const folder of twice(plugin.guides)) problems.push(`guide ${folder} is there twice`);
  for (const name of twice(plugin.files.map((f) => f.name))) problems.push(`file ${name} is there twice`);
  // Two components with one tag: the server would keep one spec and the frame the other's drawing.
  for (const tag of twice(plugin.components.map((c) => c.tag))) problems.push(`component ${tag} is there twice`);
  for (const scheme of twice(plugin.connectors.flatMap((c) => c.schemes))) problems.push(`the scheme ${scheme} is in two of its connectors`);
  if (newerThanPlatform(contract)) problems.push(newerContractProblem(contract));
  if (plugin.components.some((c) => c.figures) && (contract.major < 3 || (contract.major === 3 && contract.minor < 1))) {
    problems.push('the figures a component writes came with version 3.1 of the platform\'s contract: say "platform": "3.1"');
  }
  for (const c of plugin.components) {
    if (c.figures?.per_row && !c.figures.writes) problems.push(`${c.tag}: figures.per_row says its figures are one per row; say what they are in figures.writes`);
  }
  // Tags of the team's own components (pt-x-…) are theirs alone.
  for (const c of plugin.components) if (c.tag.startsWith('pt-x-')) problems.push(`${c.tag}: tags starting with pt-x- are for teams' own components`);
  // A translation names parts the plugin has.
  for (const [lang, t] of Object.entries(plugin.translations ?? {})) {
    const has = {
      connectors: new Set(plugin.connectors.map((c) => c.kind)),
      themes: new Set(plugin.themes.map((x) => x.id)),
      formats: new Set(plugin.formats.map((f) => f.id)),
      templates: new Set(plugin.templates.map((x) => x.id)),
      files: new Set(plugin.files.map((f) => f.name)),
    };
    for (const part of ['connectors', 'themes', 'formats', 'templates', 'files'] as const) {
      for (const id of Object.keys(t[part] ?? {})) if (!has[part].has(id)) problems.push(`translations.${lang}.${part}: it has no ${part.slice(0, -1)} ${id}`);
    }
  }
  return problems;
}

/** A manifest read as the registry reads it: its shape checked, then manifestProblems. */
export function parseManifest(value: unknown): { manifest: ManifestData } | { problems: string[] } {
  // A plugin for a newer contract may carry fields this server's schema does not know: that is what it is told.
  const declared = typeof value === 'object' && value !== null ? contractOf((value as Record<string, unknown>)['platform']) : null;
  if (declared && newerThanPlatform(declared)) return { problems: [newerContractProblem(declared)] };
  const result = Manifest.safeParse(value);
  if (!result.success) return { problems: [z.prettifyError(result.error)] };
  const problems = manifestProblems(result.data);
  return problems.length ? { problems } : { manifest: result.data };
}

/**
 * What is wrong with a plugin's folder as the registry reads it: its name, and
 * its entry and server files (inside it, there, the server module in a folder
 * of its own). has says whether a file is there, by its path in the folder.
 */
export function folderProblems(folder: string, manifest: ManifestData, has: (path: string) => boolean = (path) => existsSync(join(folder, path))): string[] {
  const problems: string[] = [];
  const root = resolve(folder);
  if (basename(root) !== manifest.name) problems.push(`its folder must be named "${manifest.name}"`);
  for (const [what, file] of [
    ['entry', manifest.entry],
    ['server', manifest.server],
  ] as const) {
    if (!file) continue;
    const full = resolve(root, file);
    if (!full.startsWith(root + sep)) problems.push(`${what} file ${file} must be inside the plugin's folder`);
    else if (!has(relative(root, full).split(sep).join('/'))) problems.push(`${what} file ${file} not found`);
    // Browsers never get the server module's folder; beside the manifest, the files it imports would be sent to them.
    else if (what === 'server' && dirname(full) === root) problems.push(`server file ${file} must be in a folder of its own, such as server/index.js`);
  }
  // Templates and guides: folders inside it, with the file that makes each what it is.
  const inside = (path: string) => resolve(root, path).startsWith(root + sep);
  for (const t of manifest.templates) {
    if (!inside(t.dashboard) || (t.sample !== undefined && !inside(t.sample))) problems.push(`template ${t.id}: its folders must be inside the plugin's folder`);
    else if (!has(`${t.dashboard}/manifest.json`)) problems.push(`template ${t.id}: ${t.dashboard}/manifest.json not found (its dashboard, as a bundle)`);
  }
  for (const g of manifest.guides) {
    if (!inside(g)) problems.push(`guide ${g} must be inside the plugin's folder`);
    else if (!has(`${g}/SKILL.md`)) problems.push(`guide ${g}: ${g}/SKILL.md not found`);
  }
  // A data file goes to browsers: never one of the server module's folder.
  const serverFolder = manifest.server ? dirname(resolve(root, manifest.server)) : null;
  for (const f of manifest.files) {
    if (!inside(f.path)) problems.push(`file ${f.name}: ${f.path} must be inside the plugin's folder`);
    else if (serverFolder && serverFolder !== root && resolve(root, f.path).startsWith(serverFolder + sep)) problems.push(`file ${f.name}: ${f.path} is in the server module's folder, which browsers never get`);
    else if (!has(f.path)) problems.push(`file ${f.name}: ${f.path} not found`);
  }
  return problems;
}

/** What a plugin would take that other plugins have: component tags, connector kinds, address schemes and formats. */
export function pluginClashes(plugin: Pick<ManifestData, 'components' | 'connectors' | 'formats'> & { files?: readonly FileSpec[] }, others: readonly Plugin[]): string[] {
  const out: string[] = [];
  for (const o of others) {
    for (const f of plugin.files ?? []) if (o.files.some((x) => x.name === f.name)) out.push(`the file ${f.name} is the plugin "${o.name}"'s`);
    for (const c of plugin.components) if (o.components.some((x) => x.tag === c.tag)) out.push(`the component ${c.tag} is the plugin "${o.name}"'s`);
    for (const c of plugin.connectors) {
      if (o.connectors.some((x) => x.kind === c.kind)) out.push(`the connector ${c.kind} is the plugin "${o.name}"'s`);
      for (const s of c.schemes) if (o.connectors.some((x) => x.schemes.includes(s))) out.push(`the scheme ${s} is the plugin "${o.name}"'s`);
    }
    for (const f of plugin.formats) if (o.formats.some((x) => x.id === f.id)) out.push(`the format ${f.id} is the plugin "${o.name}"'s`);
  }
  return out;
}

export class PluginRegistry {
  readonly #plugins = new Map<string, Plugin>();
  /** Folders the server skipped when it read them, with why. */
  readonly #skipped: Map<string, string>;

  constructor(plugins: Plugin[], skipped: Map<string, string> = new Map()) {
    this.#skipped = skipped;
    for (const p of plugins) this.#plugins.set(p.name, p);
  }

  /**
   * Reads every plugin folder: the platform's plugins folder first, then the
   * folder of plugins installed from a gallery. Invalid plugins are skipped
   * and reported. The built-in ones load first, so a plugin that reuses one of
   * their tags is the one skipped, never the built-in component; and an
   * installed plugin never replaces one of the platform's folder.
   */
  static load(dirs: string | readonly string[], log: (message: string) => void = console.warn): PluginRegistry {
    const plugins: Plugin[] = [];
    const tags = new Set<string>();
    // Connector kinds, address schemes and formats are the first plugin's that names them.
    const kinds = new Set<string>();
    const schemes = new Set<string>();
    const formats = new Set<string>();
    const files = new Set<string>();
    const skipped = new Map<string, string>();
    const [first, ...more] = typeof dirs === 'string' ? [dirs] : dirs;
    for (const dir of [first, ...more]) {
      if (!dir) continue;
      const source = dir === first ? 'shipped' : 'installed';
      if (!existsSync(dir)) {
        // The installed plugins' folder exists once one is installed.
        if (source === 'shipped') log(`Plugins folder not found: ${dir}`);
        continue;
      }
      const names = readdirSync(dir)
        .filter((n) => !n.startsWith('.'))
        .sort((a, b) => Number(BUILTIN_PLUGINS.has(b)) - Number(BUILTIN_PLUGINS.has(a)) || a.localeCompare(b));
      for (const name of names) {
        if (plugins.some((p) => p.name === name)) {
          log(`Plugin "${name}" in ${dir} skipped: a plugin of that name is already loaded`);
          skipped.set(name, 'a plugin of that name is already loaded');
          continue;
        }
        const skip = (reason: string) => {
          skipped.set(name, reason);
          log(`Plugin "${name}" skipped: ${reason}`);
        };
        const plugin = PluginRegistry.#read(dir, name, { tags, kinds, schemes, formats, files }, skip);
        if (plugin) plugins.push({ ...plugin, source });
      }
    }
    return new PluginRegistry(plugins, skipped);
  }

  /** What a plugin's component mostly shows, as its manifest says: for a template's picture (dashboards/layout.ts). */
  componentKind(tag: string): ComponentKind | undefined {
    for (const p of this.#plugins.values()) {
      const c = p.components.find((x) => x.tag === tag);
      if (c) return c.kind;
    }
    return undefined;
  }

  /** Why the server skipped a plugin folder when it started, if it did. */
  skipped(name: string): string | undefined {
    return this.#skipped.get(name);
  }

  /** One plugin folder, checked against what the plugins before it took (tags, kinds, schemes, formats, files); null when skipped. */
  static #read(
    dir: string,
    name: string,
    taken: { tags: Set<string>; kinds: Set<string>; schemes: Set<string>; formats: Set<string>; files: Set<string> },
    skip: (reason: string) => void,
  ): Plugin | null {
    const { tags, kinds, schemes, formats, files } = taken;
    const folder = join(dir, name);
    const manifestFile = join(folder, 'plugin.json');
    try {
      // A broken link or an unreadable entry skips that folder, not the start of the server.
      if (!statSync(folder).isDirectory() || !existsSync(manifestFile)) return null;
    } catch (err) {
      skip(err instanceof Error ? err.message : String(err));
      return null;
    }
    let parsed: ManifestData;
    try {
      const result = Manifest.safeParse(JSON.parse(readFileSync(manifestFile, 'utf8')));
      if (!result.success) {
        skip(z.prettifyError(result.error));
        return null;
      }
      parsed = result.data;
    } catch (err) {
      skip(err instanceof Error ? err.message : String(err));
      return null;
    }
    const problems = [...manifestProblems(parsed), ...folderProblems(folder, parsed)];
    for (const c of parsed.components) if (tags.has(c.tag)) problems.push(`component ${c.tag} already defined by another plugin`);
    for (const c of parsed.connectors) {
      if (kinds.has(c.kind)) problems.push(`connector ${c.kind} already defined by another plugin`);
      for (const scheme of c.schemes) if (schemes.has(scheme)) problems.push(`the scheme ${scheme} is already another plugin's`);
    }
    for (const f of parsed.formats) if (formats.has(f.id)) problems.push(`format ${f.id} already defined by another plugin`);
    for (const f of parsed.files) {
      if (files.has(f.name)) problems.push(`file ${f.name} already defined by another plugin`);
      else if (!problems.length && statSync(join(folder, f.path)).size > MAX_DATA_FILE_BYTES) problems.push(`file ${f.name}: ${f.path} is larger than ${MAX_DATA_FILE_BYTES / 1048576} MB`);
    }
    if (problems.length) {
      skip(problems.join('; '));
      return null;
    }
    for (const c of parsed.components) tags.add(c.tag);
    for (const c of parsed.connectors) {
      kinds.add(c.kind);
      for (const scheme of c.schemes) schemes.add(scheme);
    }
    for (const f of parsed.formats) formats.add(f.id);
    for (const f of parsed.files) files.add(f.name);
    return pluginFrom(parsed, resolve(folder), BUILTIN_PLUGINS.has(parsed.name));
  }

  list(): Plugin[] {
    return [...this.#plugins.values()];
  }

  get(name: string): Plugin | undefined {
    return this.#plugins.get(name);
  }

  /**
   * Components available to a team: built-in plugins plus the ones the team enabled. An attribute that takes a
   * kind of data file (a map) takes the names of the files of that kind those plugins carry.
   */
  components(enabled: Iterable<string>): Map<string, ComponentSpec & { plugin: string }> {
    const on = new Set(enabled);
    const mine = this.list().filter((p) => forTeam(p, on));
    const out = new Map<string, ComponentSpec & { plugin: string }>();
    for (const p of mine) {
      for (const spec of p.components) out.set(spec.tag, { ...withFiles(spec, mine), plugin: p.name });
    }
    return out;
  }

  /** Plugin names a team's dashboard frames name, built-in first: those with components to draw, and those with data files for them. */
  framePlugins(enabled: Iterable<string>): string[] {
    const on = new Set(enabled);
    return this.list()
      .filter((p) => ((p.entry && p.components.length) || p.files.length) && forTeam(p, on))
      .sort((a, b) => Number(b.builtin) - Number(a.builtin) || a.name.localeCompare(b.name))
      .map((p) => p.name);
  }

  /** A data file of a plugin, by its name, with where it is on disk; undefined when the manifest names none. */
  dataFile(plugin: string, name: string): { spec: FileSpec; path: string } | undefined {
    const spec = this.#plugins.get(plugin)?.files.find((f) => f.name === name);
    const path = spec ? this.file(plugin, spec.path) : undefined;
    return spec && path ? { spec, path } : undefined;
  }

  /** Absolute path of a file inside a plugin, or undefined if it escapes the folder. */
  file(name: string, relative: string): string | undefined {
    const p = this.#plugins.get(name);
    if (!p) return undefined;
    const full = resolve(p.dir, relative);
    return full.startsWith(p.dir + sep) && existsSync(full) ? full : undefined;
  }

  /** Whether a file of a plugin is its server module, or inside the folder that holds it: never sent to browsers. */
  isServerFile(name: string, relative: string): boolean {
    const p = this.#plugins.get(name);
    if (!p?.server) return false;
    const full = resolve(p.dir, relative);
    const server = resolve(p.dir, p.server);
    const folder = resolve(server, '..');
    return full === server || (folder !== p.dir && full.startsWith(folder + sep));
  }

  /** The design themes plugins offer, each with its plugin. */
  themes(): (ThemeSpec & { plugin: string; pluginTitle: string; texts: Texts<'name' | 'description'>; pluginTexts: Texts<'title' | 'description'> })[] {
    return this.list().flatMap((p) => p.themes.map((t) => ({ ...t, plugin: p.name, pluginTitle: p.title, texts: partTexts<'name' | 'description'>(p, 'themes', t.id), pluginTexts: pluginTexts(p) })));
  }
}

/** A plugin as the registry keeps it, from a manifest without problems (manifestProblems): its themes' tokens read. */
export function pluginFrom(parsed: ManifestData, dir: string, builtin: boolean): Plugin {
  const themes = parsed.themes.map((t) => {
    const read = readTokens(t.tokens);
    if ('problem' in read) throw new Error(`theme ${t.id}: ${read.problem.message}`);
    return { ...t, tokens: read.tokens };
  });
  return { ...parsed, themes, dir, builtin };
}

/**
 * Whether a plugin's parts are a team's: built-in ones are everyone's, a plugin of components the team's when it
 * enabled it, and one without components (themes, maps of regions…) everyone's, as there is nothing to enable.
 */
function forTeam(p: Plugin, enabled: ReadonlySet<string>): boolean {
  return p.builtin || enabled.has(p.name) || !p.components.length;
}

/** A component whose attributes that take a kind of data file list the names of those files among these plugins. */
function withFiles(spec: ComponentSpec, plugins: readonly Pick<ManifestData, 'files'>[]): ComponentSpec {
  if (!Object.values(spec.attributes).some((a) => a.files)) return spec;
  const attributes = Object.fromEntries(
    Object.entries(spec.attributes).map(([name, a]) => {
      if (!a.files) return [name, a];
      const files = plugins.flatMap((p) => p.files.filter((f) => f.kind === a.files));
      // Whoever writes the page reads what each one holds: which places, and how rows name them.
      const said = files.map((f) => `${f.name}: ${f.description ?? f.title}`).join(' ');
      return [name, { ...a, values: files.map((f) => f.name), ...(said ? { description: `${a.description} ${said}` } : {}) }];
    }),
  );
  return { ...spec, attributes };
}

export { GENERIC_COMPONENT_ATTRIBUTES };
