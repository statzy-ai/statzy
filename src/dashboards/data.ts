import { fixedFilters, withFixed } from '../shares.js';
import { DRILL_ROW_LIMIT } from '../shared/limits.js';
import { log } from '../log.js';
import type { Principal } from '../auth.js';
import { UserError } from '../errors.js';
import { TeamComponents } from '../team-components.js';
import { numberRange, parameterValue, type NumberRange } from '../shared/parameter.js';
import { DATE_PRESETS, DATE_RANGE_FIELDS, isIsoDate, resolveDateRange, todayIn, type DatePreset, type DateRange } from '../shared/template.js';
import { pinOf, teamRegion, type DatasetPins, type Workspace } from '../workspace.js';
import { normalText } from './texts.js';
import type { Language } from '../shared/languages.js';
import { dependentFilters, PARAM_FILTER_REF, sourcesForTab, type DashboardDoc } from './validate.js';
import type { ExportSink } from '../connectors/types.js';
import type { PlatformServices, VersionKind, VersionRef } from './service.js';

/**
 * A dashboard's data path: its filters resolved from a request, its data
 * sources read with the viewer's permissions (only the active tab's), one
 * source's rows for a download or a whole export, and a detail list. The
 * Dashboards service hands it the version the person may see.
 */

/** A filter's value for a request: a date range's dates, a list's choices, or the text searched ('' for none). */
export type FilterValues = Record<string, string | string[] | undefined>;
/** A filter as resolved: a period, the choices of a list, a searched text, a range of numbers, or a what-if parameter's number. */
export type FilterState = DateRange | NumberRange | string[] | string | number;
/** Longest text a search filter passes on. */
export const MAX_SEARCH = 200;

/** Data kept this long or less is live: a page showing it reads it again by itself. */
const LIVE_SECONDS = 60;
/** A live page reads its data at most this often. */
const MIN_REFRESH_SECONDS = 10;

/** An entry of a page's data sources or detail lists by a name from a request: its own entries only, never Object's. */
export function ownEntry<T>(record: Record<string, T> | undefined, name: string): T | undefined {
  return record && Object.hasOwn(record, name) ? record[name] : undefined;
}

/** A detail list's input for a list parameter: its values one per line, none when empty; numbers for float[]. */
function listInput(value: string, type: string): unknown[] {
  const items = value
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
  return type === 'float[]' ? items.map((v) => (Number.isFinite(Number(v)) ? Number(v) : v)) : items;
}

/** A version of a dashboard the person may see, as the service loads it, with the dataset versions it was published with. */
export interface LoadedVersion {
  dashboard: { doc: DashboardDoc; version: { kind: VersionKind | 'history'; number: number; author: string | null; saved_at: string } };
  pins: DatasetPins | null;
}

export class DashboardData {
  readonly #s: PlatformServices;
  readonly #who: Principal;
  readonly #ws: Workspace;
  readonly #load: (name: string, kind: VersionRef | undefined) => Promise<LoadedVersion>;
  readonly #writtenIn: (doc: Pick<DashboardDoc, 'language'>) => Promise<Language>;

  constructor(o: {
    services: PlatformServices;
    who: Principal;
    ws: Workspace;
    /** A version the person may see, or why not. */
    load: (name: string, kind: VersionRef | undefined) => Promise<LoadedVersion>;
    /** The language a page is written in. */
    writtenIn: (doc: Pick<DashboardDoc, 'language'>) => Promise<Language>;
  }) {
    this.#s = o.services;
    this.#who = o.who;
    this.#ws = o.ws;
    this.#load = o.load;
    this.#writtenIn = o.writtenIn;
  }

  /** The team's own components (pt-x-…). */
  get #own(): TeamComponents {
    return new TeamComponents(this.#s.db, this.#who.teamId);
  }

  /**
   * Resolves the filters from query values. Date range: <filter>=<preset>, or
   * custom with <filter>.from / <filter>.to. List: <filter>=<value>, repeated;
   * left out, the list's default (none: all); given empty (<filter>=), all.
   */
  async resolveFilters(doc: DashboardDoc, values: FilterValues): Promise<Record<string, FilterState>> {
    // "Today" where the team works.
    const today = todayIn((await teamRegion(this.#s, this.#who.teamId)).timeZone);
    // Names come from the page and values from the address: only their own entries count, never Object's.
    const out: Record<string, FilterState> = Object.create(null);
    const own = (key: string) => (Object.hasOwn(values, key) ? values[key] : undefined);
    const first = (key: string) => {
      const v = own(key);
      return Array.isArray(v) ? v[0] : v;
    };
    for (const f of doc.filters ?? []) {
      if (f.type === 'list') {
        const v = own(f.name);
        // Not in the address: the page's default choices. In it but empty: all, chosen on purpose.
        const given = v === undefined ? (f.default ?? []) : Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [];
        // One choice at a time: the first one asked for.
        out[f.name] = given.filter((x) => typeof x === 'string' && x !== '').slice(0, f.multiple === false ? 1 : 200);
        continue;
      }
      if (f.type === 'search') {
        // Nothing searched is '': the dataset's SQL reads it as "every row".
        const v = first(f.name);
        out[f.name] = typeof v === 'string' ? v.trim().slice(0, MAX_SEARCH) : '';
        continue;
      }
      if (f.type === 'parameter') {
        // A number the viewer sets: it never reaches a query, the page's calculations read it.
        out[f.name] = parameterValue(f, own(f.name));
        continue;
      }
      if (f.type === 'number_range') {
        // Each end a number, or null when left open: the dataset's SQL reads null as "no limit".
        out[f.name] = numberRange(f, own(`${f.name}.from`), own(`${f.name}.to`));
        continue;
      }
      // A page saved with "custom" as its default (no longer accepted) still opens, on the last 30 days.
      const fallback: DatePreset = f.default && f.default !== ('custom' as DatePreset) ? f.default : 'last_30_days';
      const requested = first(f.name);
      const preset: DatePreset = typeof requested === 'string' && (DATE_PRESETS as readonly string[]).includes(requested) ? (requested as DatePreset) : fallback;
      const from = first(`${f.name}.from`);
      const to = first(`${f.name}.to`);
      out[f.name] =
        preset === 'custom' && isIsoDate(from) && isIsoDate(to)
          ? resolveDateRange('custom', today, { from, to }, f.compare)
          : resolveDateRange(preset === 'custom' ? fallback : preset, today, undefined, f.compare);
    }
    return out;
  }

  /** The team's datasets' parameters, read once for this request, when a date range feeds one. */
  #infos: ReturnType<Workspace['datasetInfo']> | undefined;

  async #paramType(dataset: string, param: string) {
    this.#infos ??= this.#ws.datasetInfo();
    return (await this.#infos).get(dataset)?.parameters.find((p) => p.name === param)?.type;
  }

  /**
   * Dataset parameters with their filter bindings replaced by the current selection. A date range's day feeding a
   * datetime parameter is the whole day: its first second for from, its last for to.
   */
  async #bind(dataset: string, params: Record<string, unknown> | undefined, filters: Record<string, FilterState>): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const [param, value] of Object.entries(params ?? {})) {
      const m = typeof value === 'string' ? PARAM_FILTER_REF.exec(value) : null;
      if (!m) {
        out[param] = value;
        continue;
      }
      const resolved = Object.hasOwn(filters, m[1]!) ? filters[m[1]!] : undefined;
      const field = (m[2] ?? 'from') as (typeof DATE_RANGE_FIELDS)[number];
      if (typeof resolved === 'string' || typeof resolved === 'number' || Array.isArray(resolved) || resolved === undefined) out[param] = resolved;
      // A number range has from and to only; an end left open is null.
      else if ('preset' in resolved) {
        const day = resolved[field];
        out[param] = typeof day === 'string' && (await this.#paramType(dataset, param)) === 'datetime' ? `${day} ${field.endsWith('to') ? '23:59:59' : '00:00:00'}` : day;
      } else out[param] = field === 'from' || field === 'to' ? resolved[field] : undefined;
    }
    return out;
  }

  /** Runs every data source of a dashboard version with the viewer's permissions. */
  async data(
    name: string,
    kind: VersionRef | undefined,
    values: FilterValues,
    signal?: AbortSignal,
    /**
     * only: these sources and no others; also: these besides the tab's (an alert's, wherever they are);
     * signed: the filters a signed view's token fixes (shares.ts fixedFilters): over the viewer's, and the
     * sources that list a fixed filter's choices come back empty.
     */
    options: { fresh?: boolean; tab?: string | undefined; only?: string[]; also?: string[]; signed?: FilterValues | undefined } = {},
  ) {
    const { dashboard, pins } = await this.#load(name, kind);
    const signed = fixedFilters(dashboard.doc, options.signed);
    const { filters, run } = await this.#filtersOf(dashboard.doc, pins, withFixed(values, options.signed), signal, Boolean(options.fresh), signed?.names);
    // With tabs, only the data the active tab reads is loaded. Every installed component counts:
    // which attributes name a data source does not depend on the team.
    // The team's own components name data sources too: their manifests are read only when tabs need them, in the
    // versions the frame draws (the approved ones on a published page).
    let needed: Set<string> | null = null;
    if (options.only) needed = new Set(options.only);
    else if (dashboard.doc.tabs?.length) {
      const everything = this.#s.plugins.components(this.#s.plugins.list().map((p) => p.name));
      for (const spec of await this.#own.specs(dashboard.version.kind === 'published' ? 'published' : 'draft')) if (!everything.has(spec.tag)) everything.set(spec.tag, spec);
      needed = sourcesForTab(dashboard.doc, options.tab, everything);
    }
    if (needed) for (const source of options.also ?? []) needed.add(source);
    const wanted = Object.entries(dashboard.doc.data ?? {}).filter(([source]) => !needed || needed.has(source));
    // What a signed view does not give out is not read at all.
    const entries = wanted.filter(([source]) => !signed?.hidden.has(source));
    const results = await Promise.allSettled(entries.map(([source, entry]) => run(source, entry)));
    const data: Record<string, { columns: { name: string; type: string }[]; rows: unknown[][]; truncated: boolean } | { error: string }> = Object.create(null);
    for (const [source] of wanted) if (signed?.hidden.has(source)) data[source] = { columns: [], rows: [], truncated: false };
    // The page shows when its data is from: the oldest fetch among the sources, which may come from the cache.
    let loadedAt = Date.now();
    // A source whose rows are kept a minute or less (a live one) makes the page read its data again by itself.
    let refresh: number | null = null;
    entries.forEach(([source], i) => {
      const r = results[i]!;
      if (r.status === 'fulfilled') {
        data[source] = { columns: r.value.columns.map(({ name: n, type }) => ({ name: n, type })), rows: r.value.rows, truncated: r.value.truncated };
        loadedAt = Math.min(loadedAt, r.value.fetchedAt.getTime());
        const keep = r.value.keepSeconds;
        if (keep !== undefined && keep > 0 && keep <= LIVE_SECONDS) refresh = Math.max(MIN_REFRESH_SECONDS, Math.min(refresh ?? keep, keep));
      } else {
        const err = r.reason;
        data[source] = { error: err instanceof UserError ? err.message : 'The data could not be loaded.' };
        if (!(err instanceof UserError)) log.error('dashboard-data', 'A source of a dashboard could not be loaded', err, { source });
      }
    });
    // Data sources whose dataset's data is late (dataset-health.ts): the page says so, quietly, instead of a reader
    // taking an old number for today's.
    const late = entries.length
      ? await this.#s.db.query<{ name: string; newest: string | null; within_hours: number }>(
          `SELECT d.name, h.newest, (d.expect->>'within_hours')::int AS within_hours FROM datasets d JOIN dataset_health h ON h.dataset_id = d.id
            WHERE d.team_id = $1 AND d.name = ANY($2) AND h.status = 'late'`,
          [this.#who.teamId, [...new Set(entries.map(([, entry]) => entry.dataset))]],
        )
      : [];
    // Data sources whose dataset no longer gives some of the columns it was saved with (dataset-schema.ts): blocks
    // that read them show nothing, and the page says why.
    const gone = entries.length
      ? await this.#s.db.query<{ name: string; missing: string[] }>(
          `SELECT d.name, s.missing FROM datasets d JOIN dataset_schema s ON s.dataset_id = d.id
            WHERE d.team_id = $1 AND d.name = ANY($2) AND s.status = 'changed' AND jsonb_array_length(s.missing) > 0`,
          [this.#who.teamId, [...new Set(entries.map(([, entry]) => entry.dataset))]],
        )
      : [];
    return {
      name,
      version: dashboard.version,
      filters,
      data,
      loaded_at: new Date(loadedAt).toISOString(),
      // Seconds after which the page reads its data again by itself; null when none of it is live.
      refresh_seconds: refresh,
      ...(late.length
        ? {
            late: entries.flatMap(([source, entry]) => {
              const l = late.find((x) => x.name === entry.dataset);
              return l ? [{ source, label: entry.label ?? source, newest: l.newest, within_hours: l.within_hours }] : [];
            }),
          }
        : {}),
      ...(gone.length
        ? {
            columns_gone: entries.flatMap(([source, entry]) => {
              const g = gone.find((x) => x.name === entry.dataset);
              return g ? [{ source, label: entry.label ?? source, missing: g.missing }] : [];
            }),
          }
        : {}),
    };
  }

  /**
   * The filters' values for a request, and a way to run the page's data
   * sources with them. A list filter whose choices follow other filters (the
   * cities of the chosen countries) keeps only what is among its choices now,
   * read in order from the first level down: a city left over from a country
   * no longer chosen would otherwise empty the page. A source read to check
   * choices is not read again with the same parameters. A value of a filter a
   * signed view fixes is never dropped: the view is refused instead, since a
   * list left empty would show every row.
   */
  async #filtersOf(doc: DashboardDoc, pins: DatasetPins | null, values: FilterValues, signal: AbortSignal | undefined, fresh: boolean, fixed: string[] = []) {
    const filters = await this.resolveFilters(doc, values);
    const runs = new Map<string, ReturnType<Workspace['datasetRows']>>();
    const run = async (source: string, entry: NonNullable<DashboardDoc['data']>[string]) => {
      const params = await this.#bind(entry.dataset, entry.params, filters);
      const key = `${source}\n${JSON.stringify(params)}`;
      let pending = runs.get(key);
      if (!pending) {
        pending = this.#ws.datasetRows(entry.dataset, params, signal, { fresh, pin: pinOf(pins, entry.dataset), pins });
        // A failure is reported by whoever awaits it; this copy only keeps it from going unhandled.
        pending.catch(() => undefined);
        runs.set(key, pending);
      }
      return pending;
    };
    for (const f of dependentFilters(doc)) {
      const chosen = filters[f.name];
      const entry = ownEntry(doc.data, f.options.data);
      if (!Array.isArray(chosen) || !chosen.length || !entry) continue;
      const choices = await run(f.options.data, entry).catch(() => null);
      // Without all its choices (an error, rows cut off) the selection stays as it is.
      const col = choices ? choices.columns.findIndex((c) => c.name === f.options.column) : -1;
      if (!choices || choices.truncated || col < 0) continue;
      const allowed = new Set(choices.rows.map((r) => (r[col] === null || r[col] === undefined ? '' : String(r[col]))));
      const kept = chosen.filter((v) => allowed.has(v));
      if (kept.length < chosen.length && fixed.includes(f.name)) {
        throw new UserError(`The view fixes "${f.name}" to a value that is not among its choices now.`, 'forbidden', 'share.token_value', { p1: f.name });
      }
      filters[f.name] = kept;
    }
    return { filters, run };
  }

  /** The rows of one data source with the current filters, for downloads. */
  async sourceRows(name: string, kind: VersionRef | undefined, values: FilterValues, source: string, signal?: AbortSignal, signedBy?: FilterValues) {
    const { dashboard, pins } = await this.#load(name, kind);
    const signed = fixedFilters(dashboard.doc, signedBy);
    const entry = ownEntry(dashboard.doc.data, source);
    // A signed view does not give out the choices of a filter it fixes: as if the source were not there.
    if (!entry || signed?.hidden.has(source)) throw new UserError(`This dashboard has no data source "${source}".`, 'not_found', 'dashboard.no_source', { p1: source });
    const { filters } = await this.#filtersOf(dashboard.doc, pins, withFixed(values, signedBy), signal, false, signed?.names);
    const result = await this.#ws.datasetRows(entry.dataset, await this.#bind(entry.dataset, entry.params, filters), signal, { pin: pinOf(pins, entry.dataset), pins });
    return { label: entry.label ?? source, ...result };
  }

  /**
   * A data source's every row, for a whole export: checked here (the person sees the dashboard, the source is its
   * own, the filters are what they are), then read as it is written out (run), not from the cache.
   */
  async exportSource(name: string, kind: VersionRef | undefined, values: FilterValues, source: string, signal?: AbortSignal) {
    const { dashboard, pins } = await this.#load(name, kind);
    const entry = ownEntry(dashboard.doc.data, source);
    if (!entry) throw new UserError(`This dashboard has no data source "${source}".`, 'not_found', 'dashboard.no_source', { p1: source });
    const { filters } = await this.#filtersOf(dashboard.doc, pins, values, signal, false);
    const params = await this.#bind(entry.dataset, entry.params, filters);
    return {
      label: entry.label ?? source,
      run: (sink: ExportSink, stop?: AbortSignal) => this.#ws.streamDataset(entry.dataset, params, sink, stop, { pin: pinOf(pins, entry.dataset), pins }),
    };
  }

  /**
   * A detail list: the rows behind a figure. The page may only set the inputs
   * the list declares; everything else comes from the filters. In a signed
   * view, no input may set a parameter a fixed filter fills.
   */
  async drill(
    name: string,
    kind: VersionRef | undefined,
    values: FilterValues,
    drillName: string,
    inputs: Record<string, string>,
    signal?: AbortSignal,
    /** signed: the filters a signed view's token fixes, over the viewer's. */
    options: { limit?: number; signed?: FilterValues | undefined; lang?: Language | null } = {},
  ) {
    const { dashboard, pins } = await this.#load(name, kind);
    const entry = ownEntry(dashboard.doc.drill, drillName);
    if (!entry) throw new UserError(`This dashboard has no detail list "${drillName}".`, 'not_found', 'dashboard.no_drill', { p1: drillName });
    const fixed = fixedFilters(dashboard.doc, options.signed)?.names ?? [];
    values = withFixed(values, options.signed);
    // The parameters whose value reads a fixed filter: {{filters.region}}, {{ filters.period.from }}, {{filters.region|…}}.
    const reads = (value: string, f: string) => {
      const compact = value.replace(/\s+/g, '');
      return [`{{filters.${f}}}`, `{{filters.${f}.`, `{{filters.${f}|`].some((p) => compact.includes(p));
    };
    const filled = new Set(
      Object.entries(entry.params ?? {})
        .filter(([, v]) => typeof v === 'string' && fixed.some((f) => reads(v, f)))
        .map(([k]) => k),
    );
    for (const key of Object.keys(inputs)) {
      if (!entry.inputs.includes(key)) {
        throw new UserError(`The detail list "${drillName}" cannot be filtered by "${key}". Its inputs: ${entry.inputs.join(', ') || 'none'}.`, 'invalid', 'dashboard.drill_input', { p1: drillName, p2: key, p3: entry.inputs.join(', ') || 'none' });
      }
      if (filled.has(key)) throw new UserError(`In this view, "${key}" of the detail list "${drillName}" is fixed.`, 'forbidden', 'share.token_input', { p1: drillName, p2: key });
    }
    const { filters } = await this.#filtersOf(dashboard.doc, pins, values, signal, false, fixed);
    // An input that fills a list parameter (Array(String)) holds its values one per line: what a page passes as an array.
    const defs = (await this.#ws.datasetInfo()).get(entry.dataset)?.parameters ?? [];
    const typed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(inputs)) {
      const def = defs.find((d) => d.name === key);
      typed[key] = def?.type.endsWith('[]') ? listInput(value, def.type) : value;
    }
    const params = { ...(await this.#bind(entry.dataset, entry.params, filters)), ...typed };
    const result = await this.#ws.datasetRows(entry.dataset, params, signal, { limit: options.limit ?? DRILL_ROW_LIMIT, pin: pinOf(pins, entry.dataset), pins });
    // Its name and column titles in the reader's language, as the page shows them.
    const translations = options.lang && options.lang !== (await this.#writtenIn(dashboard.doc)) ? dashboard.doc.texts?.[options.lang] : undefined;
    const tr = (s: string) => (translations && Object.hasOwn(translations, normalText(s)) ? translations[normalText(s)]! : s);
    const headers = Object.fromEntries(Object.entries(entry.headers ?? {}).map(([column, title]) => [column, tr(title)]));
    return { label: entry.label ? tr(entry.label) : drillName, headers, ...result };
  }
}
