import type { Principal } from '../auth.js';
import { Dashboards } from '../dashboards/service.js';
import { nodeInfo } from '../dashboards/nodes.js';
import { TeamShares } from '../dashboards/team-shares.js';
import { UserError } from '../errors.js';
import { listGuides } from '../guides.js';
import { log } from '../log.js';
import type { McpServices } from '../mcp.js';
import { enabledPlugins, offeredTemplates } from '../plugin-templates.js';
import { numberRange, parameterValue } from '../shared/parameter.js';
import { cleanLook, DATE_PRESETS, isIsoDate, todayIn } from '../shared/template.js';
import { teamRegion, Workspace } from '../workspace.js';
import { personalNotes } from '../assistant-memory.js';
import { STARTER_NAMES, STARTS, WIZARD_PHASES, type Starter, type WizardContext } from './create.js';
import { MAX_MENTIONS, MENTION_KINDS, type ChatContext, type ChatMention, type ChatSelection, type MentionKind } from './prompt.js';

/**
 * What goes with a message to the assistant, checked against what the person
 * may see: the dashboard on screen (the version they see, its own filters,
 * what they selected in it), the things they named with @, the team's guides
 * and region, their own notes; and the creation wizard's choices. The web app
 * only names things: every value the assistant reads comes from the platform.
 */

const LANGUAGE = /^[a-z]{2}$/;

/** A row of values from the browser: plain values only, short, few. */
function rowFrom(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  // Keys come from the browser: without a prototype, "__proto__" is a key like any other.
  const out: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    if (k.length > 80) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v;
  }
  return out;
}

export const shortText = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/**
 * What the person selected, found in the page on screen. The element and its
 * html come from the stored page, never from the browser; the browser only
 * says which element (by number) and what it showed.
 */
function selectionFrom(raw: unknown, html: string, latestDraft: boolean): ChatSelection | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const info = typeof r['node'] === 'number' ? nodeInfo(html, r['node']) : null;
  if (!info) return undefined;
  const rows = Array.isArray(r['rows']) ? r['rows'] : [];
  const p = r['point'] && typeof r['point'] === 'object' ? (r['point'] as Record<string, unknown>) : null;
  return {
    block: info.block,
    tag: info.tag,
    source: info.source,
    loops: info.loops.map((loop, i) => ({ ...loop, row: rowFrom(rows[i]) })),
    attributes: info.attributes,
    text: shortText(r['text'], 300),
    point: p ? { label: shortText(p['label'], 200), column: shortText(p['column'], 80), row: rowFrom(p['row']) } : undefined,
    fromOlderVersion: !latestDraft,
  };
}

function filtersFrom(value: unknown): Record<string, string | string[]> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string | string[]> = Object.create(null);
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    if (k.length > 80) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string').slice(0, 50).map((x) => x.slice(0, 200));
  }
  return out;
}

/** Columns of a mentioned dataset that go with the message; list_datasets gives the rest. */
const MENTION_COLUMNS = 60;

/** The things the browser says the person named with @: known kinds, names as the platform writes them, each once, a few. */
function mentionsFrom(raw: unknown): { kind: MentionKind; name: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { kind: MentionKind; name: string }[] = [];
  for (const m of raw.slice(0, 20)) {
    if (!m || typeof m !== 'object') continue;
    const { kind, name } = m as Record<string, unknown>;
    if (!(MENTION_KINDS as readonly unknown[]).includes(kind) || typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(name)) continue;
    if (out.some((x) => x.kind === kind && x.name === name)) continue;
    out.push({ kind: kind as MentionKind, name });
    if (out.length === MAX_MENTIONS) break;
  }
  return out;
}

/**
 * What the person named with @, found as they may see it: a dataset of the
 * team, a dashboard they see (the version they would open), a guide of the
 * team. The browser only names them; one the person cannot see is left out.
 */
export async function resolveMentions(services: McpServices, who: Principal, raw: unknown): Promise<ChatMention[]> {
  const asked = mentionsFrom(raw);
  if (!asked.length) return [];
  const guides = asked.some((m) => m.kind === 'guide') ? await listGuides(services.db, who.teamId) : [];
  const found: ChatMention[] = [];
  for (const m of asked) {
    if (m.kind === 'dataset') {
      const d = await new Workspace(services, who).datasetDetail(m.name).catch(() => null);
      if (!d) continue;
      const columns = d.columns.slice(0, MENTION_COLUMNS).map((c) => ({ name: c.name, type: c.type, ...('note' in c && c.note ? { note: c.note } : {}) }));
      found.push({ kind: 'dataset', name: d.name, certified: d.certified, description: d.description, columns, more_columns: Math.max(0, d.columns.length - MENTION_COLUMNS) });
    } else if (m.kind === 'dashboard') {
      const d = await new Dashboards(services, who).get(m.name).catch(() => null);
      if (!d) continue;
      found.push({ kind: 'dashboard', name: d.name, title: d.doc.title, sources: Object.entries(d.doc.data ?? {}).map(([name, s]) => ({ name, dataset: s.dataset })) });
    } else {
      const g = guides.find((x) => x.name === m.name);
      if (g) found.push({ kind: 'guide', name: g.name, description: g.description });
    }
  }
  return found;
}

/** Checks the context the web app sends against what this person can see. */
export async function resolveContext(services: McpServices, who: Principal, raw: unknown): Promise<ChatContext> {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const context: ChatContext = {};
  const language = typeof r['language'] === 'string' ? r['language'] : '';
  if (LANGUAGE.test(language)) context.language = language;
  const guides = await listGuides(services.db, who.teamId);
  if (guides.length) context.guides = guides;
  // What the person asked the assistant to keep in mind about them.
  const notes = await personalNotes(services.db, who);
  if (notes) context.notes = notes;
  const region = await teamRegion(services, who.teamId);
  context.region = { today: todayIn(region.timeZone), timeZone: region.timeZone, currency: region.currency, locale: region.locale };
  const name = typeof r['dashboard'] === 'string' ? r['dashboard'] : '';
  if (name) {
    const v = r['version'];
    const kind = v === 'draft' || v === 'published' ? v : typeof v === 'number' && Number.isInteger(v) ? v : undefined;
    try {
      const dashboards = new Dashboards(services, who);
      const d = await dashboards.get(name, kind);
      const versions = await dashboards.versionsOf(d.name);
      context.dashboard = {
        name: d.name,
        title: d.doc.title,
        version: d.version.kind,
        number: d.version.number,
        draft: versions.draft,
        published: versions.published,
      };
      if (typeof r['tab'] === 'string' && (d.doc.tabs ?? []).some((t) => t.id === r['tab'])) context.tab = r['tab'] as string;
      // Only the page's own filters. Values come from the address, which anyone can write: date filters keep
      // presets and dates the server checks; the free text chosen in list filters goes as data.
      const raw = filtersFrom(r['filters']) ?? {};
      const filters: Record<string, string> = {};
      const choices: Record<string, string[]> = {};
      for (const f of d.doc.filters ?? []) {
        const value = Object.hasOwn(raw, f.name) ? raw[f.name] : undefined;
        if (f.type === 'list' || f.type === 'search') {
          // What is searched is free text too: it goes as data, cut short.
          const values = (Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []).slice(0, f.type === 'search' ? 1 : undefined);
          if (values.length) choices[f.name] = f.type === 'search' ? values.map((v) => v.slice(0, 200)) : values;
          continue;
        }
        if (f.type === 'parameter') {
          // A number the server reads itself: what the address says, kept between min and max.
          filters[f.name] = String(parameterValue(f, value));
          continue;
        }
        if (f.type === 'number_range') {
          const range = numberRange(f, raw[`${f.name}.from`], raw[`${f.name}.to`]);
          if (range.from !== null) filters[`${f.name}.from`] = String(range.from);
          if (range.to !== null) filters[`${f.name}.to`] = String(range.to);
          continue;
        }
        const preset = Array.isArray(value) ? value[0] : value;
        if (typeof preset === 'string' && (DATE_PRESETS as readonly string[]).includes(preset)) filters[f.name] = preset;
        for (const end of ['from', 'to']) {
          const key = `${f.name}.${end}`;
          const date = Object.hasOwn(raw, key) ? raw[key] : undefined;
          if (typeof date === 'string' && isIsoDate(date)) filters[key] = date;
        }
      }
      if (Object.keys(filters).length) context.filters = filters;
      if (Object.keys(choices).length) context.choices = choices;
      const latestDraft = d.version.kind === 'draft' || d.version.number === versions.draft;
      const selection = selectionFrom(r['selection'], d.doc.html, latestDraft);
      if (selection) context.selection = selection;
    } catch (err) {
      // A dashboard the person cannot see (or that is gone) is left out of the context. Anything else is
      // logged: the turn still goes, without the dashboard, rather than failing on a page detail.
      if (!(err instanceof UserError)) log.warn('chat', 'The dashboard of a message could not be read for its context', { error: err instanceof Error ? err.message : String(err) });
    }
  }
  const mentions = await resolveMentions(services, who, r['mentions']);
  if (mentions.length) context.mentions = mentions;
  return context;
}

/** The creation wizard's choices for a turn, checked against what this team has and this person can see. */
export async function resolveWizard(services: McpServices, who: Principal, raw: unknown): Promise<WizardContext | undefined> {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const w = r && r['wizard'] && typeof r['wizard'] === 'object' ? (r['wizard'] as Record<string, unknown>) : null;
  if (!w || !(WIZARD_PHASES as readonly unknown[]).includes(w['phase'])) return undefined;
  const wizard: WizardContext = { phase: w['phase'] as WizardContext['phase'], canSaveDatasets: who.role !== 'viewer' };
  if ((STARTS as readonly unknown[]).includes(w['start'])) wizard.start = w['start'] as WizardContext['start'];
  const info = await new Workspace(services, who).info();
  if (typeof w['connection'] === 'string' && info.connections.some((x) => x.name === w['connection'])) wizard.connection = w['connection'];
  else if (info.connections.length === 1) wizard.connection = info.connections[0]!.name;
  const t = w['template'] && typeof w['template'] === 'object' ? (w['template'] as Record<string, unknown>) : null;
  if (t && typeof t['starter'] === 'string' && (STARTER_NAMES as string[]).includes(t['starter'])) wizard.template = { starter: t['starter'] as Starter };
  else if (t && typeof t['dashboard'] === 'string') {
    // Only a dashboard this person can see.
    const d = await new Dashboards(services, who).get(t['dashboard']).catch(() => null);
    // A template of the team says what it is good for.
    if (d) wizard.template = { dashboard: d.name, title: d.doc.title, ...(d.template?.note ? { note: d.template.note } : {}) };
  } else if (t && typeof t['shared'] === 'string') {
    // Only a template another team shares with this one now.
    const shared = await new TeamShares(services, who).template(t['shared']).catch(() => null);
    if (shared) wizard.template = { shared: shared.id, title: shared.title, team: shared.team };
  } else if (t && typeof t['plugin'] === 'string' && typeof t['id'] === 'string') {
    // Only a template a plugin offers this team.
    const offered = offeredTemplates(services.plugins, await enabledPlugins(services.db, who.teamId)).find((x) => x.plugin === t['plugin'] && x.id === t['id']);
    if (offered) wizard.template = { plugin: offered.plugin, id: offered.id, title: offered.title, good_for: offered.good_for };
  }
  const look = cleanLook(w['look']);
  if (Object.keys(look).length) wizard.look = look;
  return wizard;
}

