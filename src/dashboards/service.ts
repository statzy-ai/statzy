import { randomUUID } from 'node:crypto';
import { fixedFilters, withFixed } from '../shares.js';
import { DRILL_ROW_LIMIT, MAX_TEMPLATE_NOTE } from '../shared/limits.js';
import { log } from '../log.js';
import type { Role } from '../admin.js';
import type { Principal } from '../auth.js';
import { isUniqueViolation, type Db } from '../db.js';
import { designLogo, resolveDesign, type ResolvedDesign } from '../design-systems.js';
import { LOGO_ASSET } from '../shared/assets.js';
import { UserError } from '../errors.js';
import type { ComponentSpec, PluginRegistry } from '../plugins.js';
import type { ServerPlugins } from '../server-plugins.js';
import { pluginSample, TeamComponents, type DrawMode } from '../team-components.js';
import { DashboardViews } from './views.js';
import { PLATFORM_SYSTEM } from '../shared/design.js';
import { numberRange, parameterValue, type NumberRange } from '../shared/parameter.js';
import { DATE_PRESETS, DATE_RANGE_FIELDS, isIsoDate, resolveDateRange, todayIn, type DatePreset, type DateRange } from '../shared/template.js';
import { pinOf, teamRegion, Workspace, type DatasetPins, type Region, type Services } from '../workspace.js';
import { listMetrics, metricMismatches, metricsOn } from '../metric-catalog.js';
import { applyTouchEdit, rebaseTouchEdit, lookWithoutDefaults, type TouchEdit } from './touch.js';
import { layoutOf } from './layout.js';
import { bundleFiles, bundleInfo, type PageFile } from '../pages.js';
import { diffDashboards, diffParsed, parseVersion, sameJson, type BlockChanges } from './diff.js';
import { checkTranslations, coverage, normalText, pageTexts, pruneTexts, textAttributes, translateDoc, type PageText, type TextAttributes, type Translations } from './texts.js';
import { LANGUAGE_CODES, LANGUAGES, languageOf, type Language } from '../shared/languages.js';
import { edits, seesPublished, type AccessFacts, type EditPolicy, type Visibility } from './access.js';
import {
  dependentFilters,
  PARAM_FILTER_REF,
  sourcesForTab,
  splitBlocks,
  validateDashboard,
  type DashboardDoc,
  type ValidationContext,
  type ValidationResult,
} from './validate.js';
import { recordOpen } from '../dashboard-opens.js';
import { notify } from '../notifications.js';
import { channelEvent } from '../channel-queue.js';
import { addAsset, assetIdsIn, assetUrls, copyAssets, listAssets, removeAsset, showsLogo, type AssetInfo } from './assets.js';
import type { ExportSink, Lane } from '../connectors/types.js';
import { dashboardReadership } from '../readership.js';
import type { DashboardScope } from '../shared/api/dashboards.js';

/** A detail list's input for a list parameter: its values one per line, none when empty; numbers for float[]. */
function listInput(value: string, type: string): unknown[] {
  const items = value
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
  return type === 'float[]' ? items.map((v) => (Number.isFinite(Number(v)) ? Number(v) : v)) : items;
}

/** The access a person read before changing it (setAccess's before): its edit policy and its grants, emails in lower case. */
function accessOf(value: unknown): { editPolicy: string; grants: { email: string; can_edit: boolean }[] } {
  const r = (value ?? {}) as Record<string, unknown>;
  if (typeof value !== 'object' || value === null || typeof r['edit_policy'] !== 'string' || !Array.isArray(r['grants']) || r['grants'].length > 500) {
    throw new UserError('before must be the access as it was read: edit_policy and grants.', 'invalid', 'dashboard.bad_grants');
  }
  const grants = r['grants'].map((g) => {
    const x = (g ?? {}) as Record<string, unknown>;
    if (typeof x['email'] !== 'string') throw new UserError('Each grant needs the email of a member of the team.', 'invalid', 'dashboard.bad_grants');
    return { email: x['email'].trim().toLowerCase(), can_edit: x['can_edit'] === true };
  });
  return { editPolicy: r['edit_policy'], grants };
}


function nameTaken(name: string): UserError {
  return new UserError(`The name "${name}" is already used in this team. Choose another one.`, 'invalid', 'dashboard.name_taken', { p1: name });
}

/** An entry of a page's data sources or detail lists by a name from a request: its own entries only, never Object's. */
function ownEntry<T>(record: Record<string, T> | undefined, name: string): T | undefined {
  return record && Object.hasOwn(record, name) ? record[name] : undefined;
}


export { DRILL_ROW_LIMIT };
/** Rows of a detail list on one page, and at most when asked. */
export const DRILL_PAGE = 100;
export const DRILL_PAGE_MAX = 500;

/**
 * Pins a version of a dashboard ($1, $2) to the latest version of every
 * dataset its data sources and detail lists read. A published version runs
 * those until it is published again. Migration 19 holds the same rule.
 */
const PIN_DATASETS = `
UPDATE dashboard_versions v
   SET dataset_pins = COALESCE((
     SELECT jsonb_object_agg(ds.name, jsonb_build_object('id', ds.id, 'version', ds.version))
       FROM datasets ds
      WHERE ds.team_id = d.team_id
        AND (EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(v.doc->'data') = 'object' THEN v.doc->'data' ELSE '{}'::jsonb END) e
                      WHERE e.value->>'dataset' = ds.name)
          OR EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(v.doc->'drill') = 'object' THEN v.doc->'drill' ELSE '{}'::jsonb END) e
                      WHERE e.value->>'dataset' = ds.name))
   ), '{}'::jsonb)
  FROM dashboards d
 WHERE d.id = $1 AND v.dashboard_id = d.id AND v.version = $2`;

/**
 * Adds to a published version's pins the datasets its datasets are built on,
 * however far down, at their latest versions: a change to a base's rules
 * reaches it, like any other change, when it is published again.
 */
async function pinBases(db: Db, dashboardId: string, version: number) {
  const [row] = await db.query<{ pins: DatasetPins | null; team_id: string }>(
    'SELECT v.dataset_pins AS pins, d.team_id FROM dashboard_versions v JOIN dashboards d ON d.id = v.dashboard_id WHERE v.dashboard_id = $1 AND v.version = $2',
    [dashboardId, version],
  );
  if (!row?.pins) return;
  const pins: DatasetPins = { ...row.pins };
  let todo = Object.values(pins);
  let added = false;
  while (todo.length) {
    const found = await db.query<{ name: string; id: string; version: number }>(
      `SELECT DISTINCT b.name, b.id, b.version
         FROM dataset_versions dv
         CROSS JOIN LATERAL unnest(dv.bases) AS base(name)
         JOIN datasets b ON b.team_id = $1 AND b.name = base.name
        WHERE (dv.dataset_id::text || ':' || dv.version) = ANY($2::text[])`,
      [row.team_id, todo.map((p) => `${p.id}:${p.version}`)],
    );
    todo = [];
    for (const f of found) {
      if (Object.hasOwn(pins, f.name)) continue;
      pins[f.name] = { id: f.id, version: f.version };
      todo.push(pins[f.name]!);
      added = true;
    }
  }
  if (added) await db.query('UPDATE dashboard_versions SET dataset_pins = $3 WHERE dashboard_id = $1 AND version = $2', [dashboardId, version, JSON.stringify(pins)]);
}

export interface PlatformServices extends Services {
  plugins: PluginRegistry;
  /** Plugin code that runs in the server: its formats to download data in. */
  serverPlugins?: ServerPlugins | undefined;
  /** Where plugins come from, for the installation admin's gallery; absent where it is not managed (tests). */
  pluginSetup?: PluginSetup | undefined;
  timeZone: string;
}

/** Who a published dashboard is for (private, area, team) and who edits it (role, listed): see dashboards/access.ts. */
export type { EditPolicy, Visibility } from './access.js';

/** The platform's plugins folder, the folder of those installed from a gallery, the gallery, and whose server code runs. */
export interface PluginSetup {
  shippedDir: string;
  installedDir: string;
  gallery: string | null;
  serverPlugins: string[];
}
/** A filter's value for a request: a date range's dates, a list's choices, or the text searched ('' for none). */
export type FilterValues = Record<string, string | string[] | undefined>;
/** A filter as resolved: a period, the choices of a list, a searched text, a range of numbers, or a what-if parameter's number. */
export type FilterState = DateRange | NumberRange | string[] | string | number;
/** Longest text a search filter passes on. */
export const MAX_SEARCH = 200;
export type VersionKind = 'draft' | 'published';
/** A version to show: the draft, the published one, or an earlier one by number (editors only). */
export type VersionRef = VersionKind | number;
/** Who saved a version: an assistant through MCP, a person in the web app, the web app's assistant, or an import of a bundle of files. */
export type VersionSource = 'mcp' | 'web' | 'ai' | 'import';

interface DashboardRow {
  id: string;
  team_id: string;
  slug: string;
  title: string;
  owner_id: string;
  owner_name: string;
  visibility: Visibility;
  draft_version: number;
  published_version: number | null;
  /** A draft newer than the published version that shows the same page (an undo back to it). */
  draft_as_published: boolean;
  area_slug: string | null;
  area_name: string | null;
  updated_at: Date | string;
  archived_at: Date | string | null;
  archived_by_name: string | null;
  /** The owner is no longer a member of the team. */
  owner_gone: boolean;
  edit_policy: EditPolicy;
  /** The person asking is a member of the dashboard's area. */
  in_area: boolean;
  /** What the person asking was granted on this dashboard, if anything. */
  my_access: 'view' | 'edit' | null;
  /** Offered as a template of the team: when, by whom, and what for. */
  template_at: Date | string | null;
  template_by_name: string | null;
  template_note: string | null;
  /** The person asking keeps it among their favourites, and last opened it then. */
  favourite: boolean;
  opened_at: Date | string | null;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Dashboards with what the person asking (the parameter `user`, such as $3) may do with each. */
const selectFor = (user: string) => `SELECT d.id, d.team_id, d.slug, d.title, d.owner_id, u.name AS owner_name, d.visibility,
                       d.draft_version, d.published_version, a.slug AS area_slug, a.name AS area_name, d.updated_at,
                       d.archived_at, au.name AS archived_by_name, d.edit_policy,
                       d.template_at, tu.name AS template_by_name, d.template_note,
                       NOT EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = d.team_id AND m.user_id = d.owner_id) AS owner_gone,
                       EXISTS (SELECT 1 FROM area_members am WHERE am.area_id = d.area_id AND am.user_id = ${user}) AS in_area,
                       (SELECT CASE WHEN g.can_edit THEN 'edit' ELSE 'view' END FROM dashboard_access g
                         WHERE g.dashboard_id = d.id AND g.user_id = ${user}) AS my_access,
                       coalesce(mk.favourite, false) AS favourite, mk.last_opened_at AS opened_at,
                       CASE WHEN d.published_version IS NOT NULL AND d.draft_version > d.published_version THEN coalesce((
                         SELECT dv.doc_hash = pv.doc_hash FROM dashboard_versions dv JOIN dashboard_versions pv ON pv.dashboard_id = dv.dashboard_id
                          WHERE dv.dashboard_id = d.id AND dv.version = d.draft_version AND pv.version = d.published_version), false)
                       ELSE false END AS draft_as_published
                  FROM dashboards d
                  JOIN users u ON u.id = d.owner_id
                  LEFT JOIN dashboard_marks mk ON mk.dashboard_id = d.id AND mk.user_id = ${user}
                  LEFT JOIN areas a ON a.id = d.area_id
                  LEFT JOIN users au ON au.id = d.archived_by
                  LEFT JOIN users tu ON tu.id = d.template_by`;

/** Data kept this long or less is live: a page showing it reads it again by itself. */
const LIVE_SECONDS = 60;
/** A live page reads its data at most this often. */
const MIN_REFRESH_SECONDS = 10;

/** A window that has not said it is still there for this long no longer counts as present. */
const PRESENCE_SECONDS = 30;

/**
 * A page with the data source a block added by hand reads: a new one on a
 * dataset of the team (its parameters at their defaults), or one it has
 * already on that dataset. Saving checks the dataset exists.
 */
function withSource(doc: DashboardDoc, source: { name: string; dataset: string } | undefined): DashboardDoc {
  if (!source) return doc;
  const had = doc.data?.[source.name];
  if (had) {
    if (had.dataset === source.dataset) return doc;
    throw new UserError(`The page reads another dataset as "${source.name}". Choose another name for this one.`, 'invalid', 'dashboard.source_taken', { p1: source.name });
  }
  return { ...doc, data: { ...(doc.data ?? {}), [source.name]: { dataset: source.dataset } } };
}

/**
 * Dashboards of the active team: listing, drafts and versions, block edits,
 * publishing and loading their data with the viewer's permissions.
 * Called by the MCP tools and by the web API.
 */
export class Dashboards {
  readonly #s: PlatformServices;
  readonly #who: Principal;
  readonly #ws: Workspace;

  /** lane: background for work nobody watches (a delivery), which leaves people a turn on each connection. */
  constructor(services: PlatformServices, who: Principal, options: { lane?: Lane } = {}) {
    this.#s = services;
    this.#who = who;
    this.#ws = new Workspace(services, who, options);
  }

  // ---- permissions ---------------------------------------------------------

  #isOwner(d: DashboardRow) {
    return d.owner_id === this.#who.userId;
  }

  /**
   * Editing the draft: its owner; a person granted edit, whatever their role;
   * a lead, for a team or area dashboard; an editor, for a team dashboard or
   * one of their area's, unless editing is only for the people listed.
   * (The same rule in SQL: EDITABLE_SQL in dashboards/access.ts.)
   */
  canEdit(d: DashboardRow): boolean {
    return edits(this.#facts(d));
  }

  /** What decides the person asking's access to a dashboard. */
  #facts(d: DashboardRow): AccessFacts {
    return { visibility: d.visibility, edit_policy: d.edit_policy, owner: this.#isOwner(d), role: this.#who.role, in_area: d.in_area, grant: d.my_access };
  }

  /**
   * Changing who sees and edits it: its owner, or a lead of the team for a team
   * or area dashboard or one whose owner left. A lead given access to someone's
   * private dashboard does not get to widen it.
   */
  canShare(d: DashboardRow): boolean {
    return this.#isOwner(d) || (this.#who.role === 'lead' && d.visibility !== 'private') || this.#ownerLeft(d);
  }

  /**
   * A lead looks after the dashboards of someone who left the team: a private
   * one would otherwise be out of everyone's reach.
   */
  #ownerLeft(d: DashboardRow): boolean {
    return d.owner_gone && this.#who.role === 'lead';
  }

  /** Archiving and restoring: whoever can edit it, or a lead when its owner left the team. */
  canManage(d: DashboardRow): boolean {
    return this.canEdit(d) || this.#ownerLeft(d);
  }

  canView(d: DashboardRow, kind: VersionKind): boolean {
    // Never published, archived or not: there is no published version to see.
    if (kind === 'published' && d.published_version === null) return false;
    // An archived dashboard is only seen by those who can restore it.
    if (d.archived_at !== null) return this.canManage(d);
    if (kind === 'published') return d.published_version !== null && (seesPublished(this.#facts(d)) || this.#ownerLeft(d));
    return this.canManage(d);
  }

  /** Deleting for good: the owner, or a lead of the team for a team or area dashboard or one whose owner left. */
  canDelete(d: DashboardRow): boolean {
    return this.#isOwner(d) || (d.visibility !== 'private' && this.#who.role === 'lead') || this.#ownerLeft(d);
  }

  #assertActive(d: DashboardRow) {
    if (d.archived_at !== null) {
      throw new UserError(`"${d.slug}" is archived. Restore it in the web app before changing it.`, 'invalid', 'dashboard.archived', { p1: d.slug });
    }
  }

  /**
   * Publishing for an audience: private only by its owner; for its area (it
   * needs one) or the team, by an editor or lead who can edit it. A viewer
   * granted edit saves drafts, but does not widen who sees it.
   */
  canPublish(d: DashboardRow, visibility: Visibility): boolean {
    if (!this.canEdit(d)) return false;
    if (visibility === 'private') return this.#isOwner(d);
    if (visibility === 'area' && !d.area_slug) return false;
    return this.#who.role !== 'viewer';
  }

  // ---- reading ---------------------------------------------------------------

  async #enabledPlugins(): Promise<string[]> {
    const rows = await this.#s.db.query<{ plugin: string }>('SELECT plugin FROM team_plugins WHERE team_id = $1', [this.#who.teamId]);
    return rows.map((r) => r.plugin);
  }

  /** The team's own components (pt-x-…), as drafts draw them: the newest version of each. */
  get #own(): TeamComponents {
    return new TeamComponents(this.#s.db, this.#who.teamId);
  }

  /** The components this team's pages can use: its plugins' and its own (the newest version, as drafts have them). */
  async #componentMap(enabled?: string[]): Promise<Map<string, ComponentSpec & { plugin: string }>> {
    const map = this.#s.plugins.components(enabled ?? (await this.#enabledPlugins()));
    for (const spec of await this.#own.specs('draft')) if (!map.has(spec.tag)) map.set(spec.tag, spec);
    return map;
  }

  async components() {
    return [...(await this.#componentMap()).values()];
  }

  /** Every component with its example and the sample data that example reads: what the studio's library draws. */
  async componentExamples() {
    const own = new Map((await this.#own.active('draft')).map((c) => [c.tag, c.spec.sample]));
    return (await this.components()).map((spec) => {
      const sample = own.get(spec.tag) ?? pluginSample(this.#s.plugins, spec.plugin);
      const reads = new Set([...(spec.example ?? '').matchAll(/\bdata="([^"]+)"/g)].map((m) => m[1]!));
      return { ...spec, sample: Object.fromEntries(Object.entries(sample).filter(([source]) => reads.has(source))) };
    });
  }

  /** The plugins the dashboard frame names for this team: their scripts, and data files its components may read. */
  async framePlugins(): Promise<string[]> {
    return this.#s.plugins.framePlugins(await this.#enabledPlugins());
  }

  /**
   * The script of the team's own components for the frame of a page of this
   * kind, by its address and hash: a draft draws the newest versions, a
   * published page the approved ones. Null when the team has none.
   */
  async ownComponents(kind: 'draft' | 'published' | 'history', address: string): Promise<{ src: string; sha256: string } | null> {
    const bundle = await this.#own.bundle(kind === 'published' ? 'published' : 'draft');
    return bundle ? { src: address.replace('{mode}', kind === 'published' ? 'published' : 'draft'), sha256: bundle.sha256 } : null;
  }

  /** The text of that script, for the frame (by its parent page) or for the server's browser. */
  async ownComponentsCode(mode: DrawMode): Promise<string | null> {
    return (await this.#own.bundle(mode))?.code ?? null;
  }

  async context(): Promise<ValidationContext> {
    const [datasets, enabled] = await Promise.all([this.#ws.datasetInfo(), this.#enabledPlugins()]);
    return { datasets, components: await this.#componentMap(enabled) };
  }

  async #find(slug: string): Promise<DashboardRow | undefined> {
    const rows = await this.#s.db.query<DashboardRow>(`${selectFor('$3')} WHERE d.team_id = $1 AND d.slug = $2`, [this.#who.teamId, slug, this.#who.userId]);
    return rows[0];
  }

  /** A dashboard the caller may see. Others in the team look exactly like missing ones. */
  async #visible(slug: string): Promise<DashboardRow> {
    const d = await this.#find(slug);
    if (!d || !(this.canView(d, 'published') || this.canView(d, 'draft'))) {
      throw new UserError(`There is no dashboard "${slug}" that you can see in this team. Use list_dashboards.`, 'not_found', 'dashboard.not_found', { p1: slug });
    }
    return d;
  }

  /** title: the dashboards table keeps the draft's; people who cannot see the draft get the published one's. */
  #summary(d: DashboardRow, title = d.title) {
    return {
      name: d.slug,
      title,
      owner: d.owner_name,
      mine: this.#isOwner(d),
      visibility: d.visibility,
      edit_policy: d.edit_policy,
      area: d.area_slug ? { id: d.area_slug, name: d.area_name } : null,
      published: d.published_version !== null,
      // A draft brought back to the published page (undone, or restored) has nothing to publish.
      unpublished_changes: d.published_version === null || (d.draft_version > d.published_version && !d.draft_as_published),
      draft_version: d.draft_version,
      published_version: d.published_version,
      can_edit: this.canEdit(d),
      can_manage: this.canManage(d),
      can_delete: this.canDelete(d),
      can_share: this.canShare(d),
      updated_at: new Date(d.updated_at).toISOString(),
      archived: d.archived_at !== null,
      archived_at: d.archived_at ? new Date(d.archived_at).toISOString() : null,
      archived_by: d.archived_by_name,
      // The person's own marks: a favourite, and when they last opened it.
      favourite: d.favourite,
      opened_at: d.opened_at ? new Date(d.opened_at).toISOString() : null,
      // Offered as a template, while it is published for the team or an area: those who see it may start from it.
      template:
        d.template_at !== null && d.published_version !== null && d.visibility !== 'private'
          ? { note: d.template_note ?? '', by: d.template_by_name, at: new Date(d.template_at).toISOString() }
          : null,
    };
  }

  /**
   * Offers a dashboard as a template of the team, with what it is good for, or
   * stops offering it (note null). Its owner or a team lead; it must be
   * published for the team or an area, so whoever is offered it can see it.
   */
  async setTemplate(slug: string, note: string | null) {
    const d = await this.#visible(slug);
    if (!this.canShare(d)) throw new UserError(`You cannot offer "${slug}" as a template.`, 'forbidden', 'dashboard.cannot_template', { p1: slug });
    if (note === null) {
      await this.#s.db.query('UPDATE dashboards SET template_at = NULL, template_by = NULL, template_note = NULL WHERE id = $1', [d.id]);
      return { name: d.slug, title: d.title, note: null };
    }
    if (d.archived_at !== null || d.published_version === null || d.visibility === 'private') {
      throw new UserError(`Publish "${slug}" for the team or an area first: a template is offered to those who see it.`, 'invalid', 'dashboard.template_unpublished', { p1: slug });
    }
    const text = note.replace(/\s+/g, ' ').trim();
    if (text.length > MAX_TEMPLATE_NOTE) {
      throw new UserError(`Say what it is good for in up to ${MAX_TEMPLATE_NOTE} characters.`, 'invalid', 'dashboard.template_note', { p1: MAX_TEMPLATE_NOTE });
    }
    await this.#s.db.query('UPDATE dashboards SET template_at = now(), template_by = $2, template_note = $3 WHERE id = $1', [d.id, this.#who.userId, text]);
    return { name: d.slug, title: d.title, note: text };
  }

  /**
   * The team's templates this person may start from, newest first: each one's
   * published title, what it is good for, who offered it, and the shape of its
   * page (no data).
   */
  async templates() {
    const rows = (
      await this.#s.db.query<DashboardRow>(
        `${selectFor('$2')} WHERE d.team_id = $1 AND d.archived_at IS NULL AND d.template_at IS NOT NULL
           AND d.published_version IS NOT NULL AND d.visibility <> 'private'
         ORDER BY d.template_at DESC`,
        [this.#who.teamId, this.#who.userId],
      )
    ).filter((d) => this.canView(d, 'published'));
    if (!rows.length) return [];
    // Every template's published page in one read.
    const docs = new Map(
      (
        await this.#s.db.query<{ id: string; doc: DashboardDoc }>(
          `SELECT d.id, v.doc FROM dashboards d JOIN dashboard_versions v ON v.dashboard_id = d.id AND v.version = d.published_version
            WHERE d.team_id = $1 AND d.id = ANY($2::uuid[])`,
          [this.#who.teamId, rows.map((d) => d.id)],
        )
      ).map((r) => [r.id, r.doc]),
    );
    return rows.flatMap((d) => {
      const doc = docs.get(d.id);
      const s = this.#summary(d);
      if (!doc || !s.template) return [];
      return [
        {
          name: s.name,
          title: doc.title,
          description: doc.description ?? null,
          note: s.template.note,
          by: s.template.by,
          at: s.template.at,
          area: s.area,
          layout: layoutOf(doc.html, doc.tabs, (tag) => this.#s.plugins.componentKind(tag)),
        },
      ];
    });
  }

  /**
   * mine: dashboards I own. team: dashboards published for the team.
   * shared: dashboards of others that someone gave me access to.
   * archived: archived dashboards I can restore; every other list leaves them out.
   */
  async list(input: { scope?: DashboardScope; query?: string; area?: string } = {}) {
    const scope = input.scope ?? 'all';
    const where = ['d.team_id = $1', scope === 'archived' ? 'd.archived_at IS NOT NULL' : 'd.archived_at IS NULL'];
    const params: unknown[] = [this.#who.teamId];
    if (scope === 'mine') {
      params.push(this.#who.userId);
      where.push(`d.owner_id = $${params.length}`);
    } else if (scope === 'team') {
      // The team's: published for the team or for an area (those outside the area are left out below).
      where.push(`d.visibility IN ('team', 'area') AND d.published_version IS NOT NULL`);
    }
    const needle = input.query?.trim().toLowerCase();
    if (needle) {
      params.push(`%${needle}%`);
      const n = `$${params.length}`;
      // The draft's title for those who see the draft, the published one's for the others (checked below).
      where.push(
        `(lower(d.title) LIKE ${n} OR d.slug LIKE ${n} OR EXISTS (SELECT 1 FROM dashboard_versions pv
           WHERE pv.dashboard_id = d.id AND pv.version = d.published_version AND lower(pv.doc->>'title') LIKE ${n}))`,
      );
    }
    if (input.area) {
      params.push(input.area);
      where.push(`a.slug = $${params.length}`);
    }
    // The person asking: whether they are in each dashboard's area, and what they were granted.
    params.push(this.#who.userId);
    const user = `$${params.length}`;
    if (scope === 'shared') {
      where.push(`d.owner_id <> ${user} AND EXISTS (SELECT 1 FROM dashboard_access g WHERE g.dashboard_id = d.id AND g.user_id = ${user})`);
    } else if (scope === 'favourites') {
      where.push('mk.favourite');
    }
    const rows = (await this.#s.db.query<DashboardRow>(`${selectFor(user)} WHERE ${where.join(' AND ')} ORDER BY d.updated_at DESC`, params)).filter(
      (d) => this.canView(d, 'published') || this.canView(d, 'draft'),
    );
    const titles = await this.#shownTitles(rows);
    const shown = rows.map((d) => this.#summary(d, titles.get(d.id) ?? d.title));
    return {
      dashboards: needle ? shown.filter((s) => s.title.toLowerCase().includes(needle) || s.name.includes(needle)) : shown,
    };
  }

  /** Someone who only sees the published version gets its title, not the draft's: those titles, by dashboard id. */
  async #shownTitles(rows: DashboardRow[]): Promise<Map<string, string>> {
    const published = rows.filter((d) => !this.canView(d, 'draft') && d.published_version !== d.draft_version);
    const titles = new Map<string, string>();
    if (published.length) {
      const r = await this.#s.db.query<{ id: string; title: string }>(
        `SELECT d.id, v.doc->>'title' AS title
           FROM dashboards d JOIN dashboard_versions v ON v.dashboard_id = d.id AND v.version = d.published_version
          WHERE d.team_id = $1 AND d.id = ANY($2::uuid[])`,
        [this.#who.teamId, published.map((d) => d.id)],
      );
      for (const t of r) titles.set(t.id, t.title);
    }
    return titles;
  }

  async get(slug: string, ref?: VersionRef) {
    return (await this.#load(slug, ref)).dashboard;
  }

  /** A dashboard the person sees: its id (for what is kept with it, such as conversations) and its draft and published version numbers. */
  async versionsOf(slug: string): Promise<{ id: string; draft: number; published: number | null }> {
    const d = await this.#visible(slug);
    return { id: d.id, draft: d.draft_version, published: d.published_version };
  }

  /**
   * The person opened a dashboard they see: when, kept with their account
   * (their recents), and a visit counted when the last open was half an hour
   * ago or more, so reloads and edits do not count again.
   */
  async opened(slug: string) {
    const d = await this.#visible(slug);
    await this.#s.db.query(
      `INSERT INTO dashboard_marks (user_id, dashboard_id, last_opened_at, opens) VALUES ($1, $2, now(), 1)
       ON CONFLICT (user_id, dashboard_id) DO UPDATE SET
         opens = dashboard_marks.opens + CASE WHEN dashboard_marks.last_opened_at IS NULL OR dashboard_marks.last_opened_at < now() - interval '30 minutes' THEN 1 ELSE 0 END,
         last_opened_at = now()`,
      [this.#who.userId, d.id],
    );
    // And for the team's leads: who reads what (readership.ts).
    await recordOpen(this.#s.db, d.id, this.#who.userId);
  }

  /** How often a dashboard was opened lately, and by how many: for those who may change it (counts, never names). */
  async usage(slug: string, days: number) {
    const d = await this.#visible(slug);
    if (!this.canEdit(d)) throw new UserError('Only those who may change a dashboard see how often it is read.', 'forbidden', 'dashboard.usage_forbidden');
    return dashboardReadership(this.#s.db, d.id, days);
  }

  /**
   * The person's own default view of a dashboard of the team, read with the dashboard so the page opens on it
   * before asking for data; null when they have none. Called once the dashboard was read for them.
   */
  async defaultView(slug: string): Promise<string | null> {
    const [row] = await this.#s.db.query<{ query: string }>(
      `SELECT v.query FROM dashboard_views v JOIN dashboards d ON d.id = v.dashboard_id
        WHERE d.team_id = $1 AND d.slug = $2 AND v.user_id = $3 AND v.is_default LIMIT 1`,
      [this.#who.teamId, slug, this.#who.userId],
    );
    return row?.query ?? null;
  }

  /** The filters saved as views on a dashboard the person sees: theirs, and those shared with everyone who sees it. */
  async viewsOf(slug: string) {
    const d = await this.#visible(slug);
    return new DashboardViews(this.#s.db, this.#who.userId, { id: d.id, canEdit: this.canEdit(d) });
  }

  /** A dashboard the person sees, kept among their favourites or no longer. */
  async setFavourite(slug: string, on: boolean) {
    const d = await this.#visible(slug);
    await this.#s.db.query(
      `INSERT INTO dashboard_marks (user_id, dashboard_id, favourite) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dashboard_id) DO UPDATE SET favourite = EXCLUDED.favourite`,
      [this.#who.userId, d.id, on],
    );
    return { favourite: on };
  }

  /** The dashboards of the team the person opened last, newest first, as they may see them now. */
  async recent(limit = 8) {
    // The person's own opens, newest first, a page at a time until enough of them are still theirs to see.
    const page = Math.max(limit * 2, 20);
    const kept: DashboardRow[] = [];
    for (let offset = 0; kept.length < limit; offset += page) {
      const rows = await this.#s.db.query<DashboardRow>(
        `${selectFor('$2')} WHERE d.team_id = $1 AND d.archived_at IS NULL AND mk.last_opened_at IS NOT NULL
         ORDER BY mk.last_opened_at DESC, d.id LIMIT $3 OFFSET $4`,
        [this.#who.teamId, this.#who.userId, page, offset],
      );
      kept.push(...rows.filter((d) => this.canView(d, 'published') || this.canView(d, 'draft')));
      if (rows.length < page) break;
    }
    const shown = kept.slice(0, limit);
    const titles = await this.#shownTitles(shown);
    return shown.map((d) => ({ name: d.slug, title: titles.get(d.id) ?? d.title, at: new Date(d.opened_at!).toISOString() }));
  }

  /**
   * A version of a dashboard, and for the published one the dataset versions
   * it was published with (pins). Drafts and earlier versions read the latest
   * version of each dataset (pins: null).
   */
  async #load(slug: string, ref?: VersionRef) {
    const d = await this.#visible(slug);
    let chosen: VersionKind | 'history';
    let version: number;
    if (typeof ref === 'number') {
      // Earlier versions are part of the history, which only editors see.
      if (!this.canEdit(d) || !Number.isInteger(ref) || ref < 1 || ref > d.draft_version) {
        throw new UserError(`"${slug}" has no version ${ref} that you can see.`, 'not_found', 'dashboard.no_version', { p1: slug, p2: ref });
      }
      version = ref;
      chosen = ref === d.draft_version ? 'draft' : 'history';
    } else {
      const kind: VersionKind = ref ?? (this.canView(d, 'published') ? 'published' : 'draft');
      if (!this.canView(d, kind)) {
        throw new UserError(
          kind === 'published' ? `Dashboard "${slug}" has not been published yet.` : `You cannot see the draft of "${slug}".`,
          'not_found',
          kind === 'published' ? 'dashboard.not_published' : 'dashboard.draft_hidden',
          { p1: slug },
        );
      }
      chosen = kind;
      version = kind === 'published' ? d.published_version! : d.draft_version;
    }
    const rows = await this.#s.db.query<{ doc: DashboardDoc; created_at: Date | string; author: string | null; dataset_pins: DatasetPins | null }>(
      `SELECT v.doc, v.created_at, u.name AS author, v.dataset_pins
         FROM dashboard_versions v LEFT JOIN users u ON u.id = v.author_id
        WHERE v.dashboard_id = $1 AND v.version = $2`,
      [d.id, version],
    );
    const v = rows[0]!;
    return {
      dashboard: {
        // Someone who cannot see the draft gets the title of the version they see.
        ...this.#summary(d, this.canView(d, 'draft') ? d.title : v.doc.title),
        version: { kind: chosen, number: version, author: v.author, saved_at: new Date(v.created_at).toISOString() },
        can_publish_team: this.canPublish(d, 'team'),
        can_publish_area: this.canPublish(d, 'area'),
        can_publish_private: this.canPublish(d, 'private'),
        doc: v.doc,
      },
      // A published version without pins (none was recorded) reads the latest versions.
      pins: chosen === 'published' ? v.dataset_pins : null,
    };
  }

  async validate(doc: unknown): Promise<ValidationResult> {
    return validateDashboard(doc, await this.context());
  }

  #invalid(result: ValidationResult): UserError {
    return new UserError(
      `The dashboard was not saved because it has ${result.errors.length} problem(s):\n- ${result.errors.join('\n- ')}`,
      'invalid',
      'dashboard.invalid',
      { p1: result.errors.length, p2: result.errors.join('\n- ') },
    );
  }

  async #areaId(area: string | undefined): Promise<string | null | undefined> {
    if (area === undefined) return undefined;
    if (area === '') return null;
    const rows = await this.#s.db.query<{ id: string }>('SELECT id FROM areas WHERE team_id = $1 AND slug = $2', [this.#who.teamId, area]);
    if (!rows[0]) {
      const all = await this.#s.db.query<{ slug: string }>('SELECT slug FROM areas WHERE team_id = $1 ORDER BY slug', [this.#who.teamId]);
      const areas = all.map((a) => a.slug).join(', ');
      throw new UserError(`There is no area "${area}" in this team. Areas: ${areas || 'none'}.`, 'invalid', areas ? 'dashboard.no_area' : 'dashboard.no_areas', { p1: area, p2: areas });
    }
    return rows[0].id;
  }

  /**
   * Saves a new draft version, creating the dashboard if needed. Drafts are
   * never published by this call.
   *
   * baseVersion is the draft version the caller read. When given (or required,
   * with null) and the dashboard exists, nothing is saved if a newer draft
   * appeared since: the caller would overwrite changes it never saw. The check
   * and the write happen on the locked dashboard row, so two saves on the same
   * base cannot both succeed.
   */
  async save(input: { name: string; doc: unknown; area?: string | undefined; source: VersionSource; baseVersion?: number | null | undefined }) {
    if (!SLUG.test(input.name) || input.name.length > 60) {
      throw new UserError(`Invalid dashboard name "${input.name}". Use lowercase letters, digits and hyphens, e.g. lead-funnel.`, 'invalid', 'dashboard.invalid_name', { p1: input.name });
    }
    const context = await this.context();
    const result = validateDashboard(input.doc, context);
    if (!result.ok || !result.doc) throw this.#invalid(result);
    let doc = result.doc;
    // A key figure named like one of the team's metrics that works out something else: the same word, two numbers.
    for (const m of metricMismatches(doc, await listMetrics(this.#s.db, this.#who.teamId))) {
      result.warnings.push(
        `The key figure "${m.label}" reads ${m.reads}, but the team's metric "${m.metric.title}" is ${m.metric.aggregate} of ${m.metric.column ? `${m.metric.dataset}.${m.metric.column}` : `the rows of ${m.metric.dataset}`}${m.metric.where ? ` where ${m.metric.where}` : ''}. Read the metric's dataset, or label the figure otherwise.`,
      );
    }
    // A page made outside: its files must be this team's.
    if (doc.page && !(await bundleInfo(this.#s.db, doc.page.bundle, this.#who.teamId))) {
      throw new UserError(
        `page.bundle "${doc.page.bundle}" is not a page of this team. Upload the page's files with save_page.`,
        'invalid',
        'page.not_found',
      );
    }
    const areaId = await this.#areaId(input.area);
    const existing = await this.#find(input.name);
    if (existing && !this.canEdit(existing)) {
      throw new UserError(`The name "${input.name}" is already used in this team by a dashboard you cannot edit. Choose another name.`, 'forbidden', 'dashboard.name_taken', { p1: input.name });
    }
    if (existing) this.#assertActive(existing);
    if (existing) this.#checkMove(existing, input.area === undefined ? undefined : input.area || null);
    // A first check before any work; the one that counts is made on the locked row below.
    if (existing && input.baseVersion !== undefined) this.#checkBase(existing.slug, existing.draft_version, input.baseVersion);
    // The latest draft when the save started: what the new version is compared with.
    let previous: DashboardDoc | undefined;
    if (existing) {
      const latest = await this.#s.db.query<{ doc: DashboardDoc }>('SELECT doc FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2', [
        existing.id,
        existing.draft_version,
      ]);
      previous = latest[0]?.doc;
    }
    // The page's translations stay with it: a save that leaves them out (the assistant's, an import) keeps the draft's.
    const given = input.doc && typeof input.doc === 'object' ? (input.doc as Record<string, unknown>) : {};
    if (previous?.texts && !('texts' in given)) doc = { ...doc, texts: previous.texts };
    if (previous?.language && !('language' in given)) doc = { ...doc, language: previous.language };
    // And those of texts it no longer has go: a changed heading shows as written until it is translated again.
    doc = pruneTexts(doc, textAttributes(context.components));
    // The same page as the draft the caller started from: no new version, so the history only lists real changes.
    if (existing && previous && sameJson(previous, doc)) {
      if (areaId !== undefined) await this.#s.db.query('UPDATE dashboards SET area_id = $2, updated_at = now() WHERE id = $1', [existing.id, areaId]);
      return {
        name: input.name,
        status: 'unchanged' as const,
        version: existing.draft_version,
        message: 'The draft already looks like this: nothing was saved.',
        blocks: result.blocks,
        warnings: result.warnings,
      };
    }
    let saved: { status: 'created' | 'updated'; version: number };
    try {
      saved = await this.#s.db.transaction(async (tx) => {
        if (!existing) {
          const id = randomUUID();
          await tx.query(
            `INSERT INTO dashboards (id, team_id, area_id, slug, title, owner_id, draft_version)
             VALUES ($1, $2, $3, $4, $5, $6, 1)`,
            [id, this.#who.teamId, areaId ?? null, input.name, doc.title, this.#who.userId],
          );
          await tx.query(
            'INSERT INTO dashboard_versions (dashboard_id, version, doc, author_id, source, changes) VALUES ($1, 1, $2, $3, $4, $5)',
            [id, JSON.stringify(doc), this.#who.userId, input.source, JSON.stringify(diffDashboards(null, doc))],
          );
          return { status: 'created' as const, version: 1 };
        }
        // The row stays locked until the new version is written: the base is compared with what is there now.
        const locked = await tx.query<{ draft_version: number; archived_at: Date | string | null }>(
          'SELECT draft_version, archived_at FROM dashboards WHERE id = $1 FOR UPDATE',
          [existing.id],
        );
        const row = locked[0];
        if (!row) {
          throw new UserError(`There is no dashboard "${input.name}" that you can see in this team. Use list_dashboards.`, 'not_found', 'dashboard.not_found', { p1: input.name });
        }
        if (row.archived_at !== null) this.#assertActive({ ...existing, archived_at: row.archived_at });
        if (typeof input.baseVersion === 'number') this.#checkBase(existing.slug, row.draft_version, input.baseVersion);
        const next = row.draft_version + 1;
        // What it changed from the version before it, stored so the history does not read every page.
        // Someone may have saved since this save read the draft (without a base): then that version is the one before.
        const before =
          row.draft_version === existing.draft_version && previous
            ? previous
            : (await tx.query<{ doc: DashboardDoc }>('SELECT doc FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2', [existing.id, row.draft_version]))[0]?.doc;
        await tx.query(
          'INSERT INTO dashboard_versions (dashboard_id, version, doc, author_id, source, changes) VALUES ($1, $2, $3, $4, $5, $6)',
          [existing.id, next, JSON.stringify(doc), this.#who.userId, input.source, JSON.stringify(diffDashboards(before ?? null, doc))],
        );
        await tx.query(
          `UPDATE dashboards SET draft_version = $2, title = $3, updated_at = now()${areaId !== undefined ? ', area_id = $4' : ''} WHERE id = $1`,
          areaId !== undefined ? [existing.id, next, doc.title, areaId] : [existing.id, next, doc.title],
        );
        return { status: 'updated' as const, version: next };
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Someone else wrote first: another version with the same number, or another dashboard with this name.
      if (!existing) throw nameTaken(input.name);
      const now = await this.#find(input.name);
      throw this.#stale(input.name, now?.draft_version ?? existing.draft_version, typeof input.baseVersion === 'number' ? input.baseVersion : existing.draft_version);
    }
    return { name: input.name, ...saved, blocks: result.blocks, warnings: result.warnings };
  }

  /** The latest draft of a dashboard the caller can edit. */
  async #latestDraft(name: string) {
    const current = await this.get(name, 'draft').catch(async (err: unknown) => {
      const d = await this.#find(name);
      // Saying "you cannot edit it" only about a dashboard the person can see: a private one stays unseen.
      if (d && !this.canEdit(d) && this.canView(d, 'published')) {
        throw new UserError(`You cannot edit "${name}".`, 'forbidden', 'dashboard.cannot_edit', { p1: name });
      }
      throw err;
    });
    // A lead looking after a private dashboard whose owner left reads its draft, and cannot change it.
    if (!current.can_edit) throw new UserError(`You cannot edit "${name}".`, 'forbidden', 'dashboard.cannot_edit', { p1: name });
    return current;
  }

  async #draftBlock(name: string, block: string, baseVersion: number | null | undefined) {
    const current = await this.#latestDraft(name);
    if (baseVersion !== undefined) this.#checkBase(name, current.version.number, baseVersion);
    const blocks = splitBlocks(current.doc.html);
    const target = blocks.find((b) => b.name === block);
    if (!target) {
      const list = blocks.map((b) => `"${b.name}"`).join(', ');
      throw new UserError(`There is no block "${block}" in "${name}". Blocks: ${list}.`, 'invalid', 'dashboard.no_block_in', { p1: block, p2: name, p3: list });
    }
    return { current, target };
  }

  /** Data sources after adding or replacing some by name; null removes one. */
  #mergeData(data: DashboardDoc['data'], changes: Record<string, Record<string, unknown> | null> | undefined): DashboardDoc['data'] {
    if (!changes) return data;
    // Without a prototype, a name such as "__proto__" is a key like any other.
    const merged: Record<string, unknown> = Object.assign(Object.create(null) as Record<string, unknown>, data ?? {});
    for (const [source, entry] of Object.entries(changes)) {
      if (entry === null) delete merged[source];
      else merged[source] = entry;
    }
    return merged as DashboardDoc['data'];
  }

  async editBlock(input: {
    name: string;
    action: 'replace' | 'insert_after' | 'insert_before' | 'remove';
    block: string;
    html?: string;
    /** Data sources to add or replace by name in the same draft; null removes one. */
    data?: Record<string, Record<string, unknown> | null>;
    source: VersionSource;
    baseVersion?: number | null | undefined;
  }) {
    const { current, target } = await this.#draftBlock(input.name, input.block, input.baseVersion);
    const html = current.doc.html;
    if (input.action !== 'remove' && !input.html?.trim()) throw new UserError('Send the html of the block.', 'invalid', 'dashboard.block_html');
    const piece = `\n${input.html?.trim() ?? ''}\n`;
    let next: string;
    switch (input.action) {
      case 'replace':
        next = html.slice(0, target.start) + piece.trim() + html.slice(target.end);
        break;
      case 'insert_after':
        next = html.slice(0, target.end) + piece + html.slice(target.end);
        break;
      case 'insert_before':
        next = html.slice(0, target.start) + piece + html.slice(target.start);
        break;
      case 'remove':
        next = html.slice(0, target.start) + html.slice(target.end);
        break;
    }
    const data = this.#mergeData(current.doc.data, input.data);
    // Saved only on top of the draft it was made on.
    return this.save({ name: input.name, doc: { ...current.doc, html: next, ...(data ? { data } : {}) }, source: input.source, baseVersion: current.version.number });
  }

  /**
   * Replaces one exact piece of a block of the latest draft: the piece must
   * appear exactly once in that block. Lets the AI change only what a person
   * selected, without sending the whole block.
   */
  async replaceInBlock(input: {
    name: string;
    block: string;
    old: string;
    html: string;
    data?: Record<string, Record<string, unknown> | null>;
    source: VersionSource;
    baseVersion?: number | null | undefined;
  }) {
    if (!input.old) throw new UserError('Send old_html: the exact text to replace.', 'invalid', 'dashboard.old_html');
    const { current, target } = await this.#draftBlock(input.name, input.block, input.baseVersion);
    const html = current.doc.html;
    const text = html.slice(target.start, target.end);
    const at = text.indexOf(input.old);
    if (at < 0) {
      throw new UserError(
        `old_html does not appear in block "${input.block}" of the latest draft. Read the draft with get_dashboard and copy the exact text.`,
        'invalid',
        'dashboard.old_html_missing',
        { p1: input.block },
      );
    }
    const count = text.split(input.old).length - 1;
    if (count > 1) {
      throw new UserError(`old_html appears ${count} times in block "${input.block}". Include more of the surrounding html so it appears once.`, 'invalid', 'dashboard.old_html_many', {
        p1: count,
        p2: input.block,
      });
    }
    const next = html.slice(0, target.start) + text.slice(0, at) + input.html + text.slice(at + input.old.length) + html.slice(target.end);
    const data = this.#mergeData(current.doc.data, input.data);
    return this.save({ name: input.name, doc: { ...current.doc, html: next, ...(data ? { data } : {}) }, source: input.source, baseVersion: current.version.number });
  }

  /**
   * The versions of a dashboard, newest first, with who saved each, how, and what it changed. Editors only. The
   * newest `limit` versions, or those before version `before`; `more` says whether older ones are left.
   */
  async history(slug: string, limit = 50, before?: number) {
    const d = await this.#find(slug);
    if (!d || !this.canEdit(d)) {
      throw new UserError(`There is no dashboard "${slug}" that you can edit in this team.`, 'not_found', 'dashboard.not_found', { p1: slug });
    }
    // Each version stores what it changed when it is saved: the pages themselves are not read.
    const rows = await this.#s.db.query<{ version: number; changes: BlockChanges | null; created_at: Date | string; author: string | null; source: VersionSource }>(
      `SELECT v.version, v.changes, v.created_at, u.name AS author, v.source
         FROM dashboard_versions v LEFT JOIN users u ON u.id = v.author_id
        WHERE v.dashboard_id = $1 AND ($3::int IS NULL OR v.version < $3) ORDER BY v.version DESC LIMIT $2`,
      [d.id, limit, before ?? null],
    );
    const missing = rows.filter((r) => r.changes === null);
    if (missing.length) {
      const filled = await this.#fillChanges(d.id, missing.map((r) => r.version));
      for (const r of missing) r.changes = filled.get(r.version) ?? { added: [], changed: [], removed: [], settings: false };
    }
    return {
      draft: d.draft_version,
      published: d.published_version,
      // Version 1 is the first: below the last one listed, others are left unless that was it.
      more: (rows.at(-1)?.version ?? 1) > 1,
      versions: rows.map((r) => ({
        number: r.version,
        author: r.author,
        source: r.source,
        saved_at: new Date(r.created_at).toISOString(),
        changes: r.changes!,
      })),
    };
  }

  /**
   * What versions saved before changes were stored (migration 19) changed:
   * computed from their pages and the ones before them, and written back so
   * it is done once.
   */
  async #fillChanges(dashboardId: string, versions: number[]): Promise<Map<number, BlockChanges>> {
    const wanted = [...new Set(versions.flatMap((v) => [v, v - 1]))].filter((v) => v >= 1);
    const docs = await this.#s.db.query<{ version: number; doc: DashboardDoc }>(
      'SELECT version, doc FROM dashboard_versions WHERE dashboard_id = $1 AND version = ANY($2::int[])',
      [dashboardId, wanted],
    );
    // Each page is split into blocks once, then compared with the one before it.
    const parsed = new Map(docs.map((r) => [r.version, parseVersion(r.doc)]));
    const out = new Map<number, BlockChanges>();
    for (const v of versions) {
      const after = parsed.get(v);
      if (after) out.set(v, diffParsed(parsed.get(v - 1) ?? null, after));
    }
    await this.#s.db
      .query(
        `UPDATE dashboard_versions v SET changes = x.changes
           FROM jsonb_to_recordset($2::jsonb) AS x(version integer, changes jsonb)
          WHERE v.dashboard_id = $1 AND v.version = x.version AND v.changes IS NULL`,
        [dashboardId, JSON.stringify([...out].map(([version, changes]) => ({ version, changes })))],
      )
      // The history is still right; it is only computed again next time.
      .catch((err: unknown) => log.error('history', 'Could not store the changes of older versions', err));
    return out;
  }

  /** Where a data source of a dashboard comes from, for a person who can see that version. */
  async sourceInfo(slug: string, kind: VersionRef | undefined, source: string) {
    const { dashboard, pins } = await this.#load(slug, kind);
    const entry = ownEntry(dashboard.doc.data, source);
    if (!entry) throw new UserError(`This dashboard has no data source "${source}".`, 'not_found', 'dashboard.no_source', { p1: source });
    // The published version shows the dataset version it was published with.
    const dataset = await this.#ws.datasetSource(entry.dataset, pinOf(pins, entry.dataset)).catch(() => null);
    return {
      source,
      label: entry.label ?? source,
      dataset: entry.dataset,
      dataset_version: dataset?.version ?? null,
      params: entry.params ?? {},
      description: dataset?.description ?? null,
      certified: dataset?.certified ?? false,
      certified_by: dataset?.certified_by ?? null,
      columns: dataset?.columns ?? [],
      sql: dataset?.sql ?? null,
      cache_seconds: dataset?.cache_seconds ?? null,
      based_on: dataset?.based_on ?? [],
      // The team's metrics said on this dataset: what a figure of it means, as the team agreed it.
      metrics: (await metricsOn(this.#s.db, this.#who.teamId, entry.dataset)).map((m) => ({
        name: m.name,
        title: m.title,
        definition: m.definition,
        column: m.column,
        aggregate: m.aggregate,
        where: m.where,
        status: m.status,
      })),
    };
  }

  #checkBase(name: string, draft: number, base: number | null) {
    if (base === null) {
      throw new UserError(
        `"${name}" already exists: pass base_version, the draft version you read with get_dashboard, so changes saved since are not overwritten.`,
        'invalid',
        'dashboard.base_required',
        { p1: name },
      );
    }
    if (base !== draft) throw this.#stale(name, draft, base);
  }

  #stale(name: string, draft: number, base: number): UserError {
    return new UserError(
      `Nothing was saved: the draft of "${name}" is now version ${draft}, not version ${base}. Someone saved it after you read it. Read it again with get_dashboard and make your change on version ${draft}.`,
      'invalid',
      'dashboard.stale',
      { p1: name, p2: draft, p3: base },
    );
  }

  /** One saved version of a dashboard the caller can edit, to compare or restore it. */
  async version(slug: string, version: number): Promise<{ id: string; title: string; draft_version: number; doc: DashboardDoc }> {
    const d = await this.#find(slug);
    if (!d || !this.canEdit(d)) {
      throw new UserError(`There is no dashboard "${slug}" that you can edit in this team.`, 'not_found', 'dashboard.not_found', { p1: slug });
    }
    const rows = await this.#s.db.query<{ doc: DashboardDoc }>('SELECT doc FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2', [d.id, version]);
    if (!rows[0]) throw new UserError(`"${slug}" has no version ${version}.`, 'not_found', 'dashboard.no_version', { p1: slug, p2: version });
    return { id: d.id, title: d.title, draft_version: d.draft_version, doc: rows[0].doc };
  }

  /**
   * What changes from one version of a dashboard to another: by default, from the one published to the draft, so an
   * editor sees what publishing would change. Editors only, as the history.
   */
  async compare(slug: string, from?: number, to?: number): Promise<{ from: number; to: number; changes: BlockChanges }> {
    const d = await this.#find(slug);
    if (!d || !this.canEdit(d)) {
      throw new UserError(`There is no dashboard "${slug}" that you can edit in this team.`, 'not_found', 'dashboard.not_found', { p1: slug });
    }
    const a = from ?? d.published_version;
    if (a === null) {
      throw new UserError(`"${slug}" has never been published: there is no published version to compare with.`, 'invalid', 'dashboard.compare_unpublished', { p1: slug });
    }
    const b = to ?? d.draft_version;
    const rows = await this.#s.db.query<{ version: number; doc: DashboardDoc }>('SELECT version, doc FROM dashboard_versions WHERE dashboard_id = $1 AND version = ANY($2::int[])', [
      d.id,
      [a, b],
    ]);
    const docs = new Map(rows.map((r) => [r.version, r.doc]));
    for (const v of [a, b]) if (!docs.has(v)) throw new UserError(`"${slug}" has no version ${v}.`, 'not_found', 'dashboard.no_version', { p1: slug, p2: v });
    return { from: a, to: b, changes: diffDashboards(docs.get(a)!, docs.get(b)!) };
  }

  // ---- the page in other languages (FEAT-25) ---------------------------------------

  /** The attributes of the team's components people read: what a translation changes besides the page's own texts. */
  async #textAttributes(): Promise<TextAttributes> {
    return textAttributes(await this.#componentMap(await this.#enabledPlugins()));
  }

  /** The language a page is written in: its own, else the team's. */
  async writtenIn(doc: Pick<DashboardDoc, 'language'>): Promise<Language> {
    return doc.language ?? languageOf((await teamRegion(this.#s, this.#who.teamId)).locale);
  }

  /**
   * A version as a reader in `lang` sees it: with its translations into that
   * language when it has any, else as written (translated: null). Texts not
   * translated yet stay as written.
   */
  async inLanguage(doc: DashboardDoc, lang: Language | null): Promise<{ doc: DashboardDoc; translated: Language | null; written: Language }> {
    const written = await this.writtenIn(doc);
    const translations = lang && lang !== written ? doc.texts?.[lang] : undefined;
    if (!translations || !Object.keys(translations).length) return { doc, translated: null, written };
    return { doc: translateDoc(doc, translations, await this.#textAttributes()), translated: lang, written };
  }

  /** The texts people read in the latest draft, and its translations, with how much of it each language has: for editors. */
  async texts(slug: string) {
    const current = await this.#latestDraft(slug);
    const texts = pageTexts(current.doc, await this.#textAttributes());
    const written = await this.writtenIn(current.doc);
    const translations = current.doc.texts ?? {};
    return {
      version: current.version.number,
      language: written,
      /** The page says its language itself; else it is the team's. */
      language_set: current.doc.language !== undefined,
      texts,
      translations,
      languages: LANGUAGE_CODES.filter((l) => l !== written).map((l) => ({ language: l, ...coverage(texts, translations[l]) })),
    };
  }

  /**
   * Changes the latest draft's translations, or the language it is written in
   * (null: the team's), as a new draft. Each language's texts given are set,
   * an empty one takes its translation out; null for a language takes all of
   * it out. Texts the page does not have are left out (ignored says how
   * many); a translation that would break the page (a binding lost) is not
   * saved, and neither is anything else of the call.
   */
  async setTexts(
    slug: string,
    input: { language?: Language | null | undefined; texts?: Partial<Record<Language, Translations | null>> | undefined },
    baseVersion: number | undefined,
    source: VersionSource,
  ) {
    const current = await this.#latestDraft(slug);
    if (baseVersion !== undefined) this.#checkBase(slug, current.version.number, baseVersion);
    const doc = current.doc;
    const language = input.language === undefined ? doc.language : (input.language ?? undefined);
    const written = await this.writtenIn({ language });
    const page = pageTexts(doc, await this.#textAttributes());
    const texts: Partial<Record<Language, Translations>> = { ...(doc.texts ?? {}) };
    const problems: string[] = [];
    let ignored = 0;
    for (const [lang, given] of Object.entries(input.texts ?? {}) as [Language, Translations | null][]) {
      if (!Object.hasOwn(LANGUAGES, lang)) continue;
      if (lang === written) {
        throw new UserError(`The page is written in ${LANGUAGES[written]}: it needs no translation into it.`, 'invalid', 'dashboard.texts_written', { p1: LANGUAGES[written] });
      }
      if (given === null) {
        delete texts[lang];
        continue;
      }
      const merged: Translations = Object.assign(Object.create(null) as Translations, texts[lang] ?? {});
      const set: Translations = Object.create(null) as Translations;
      for (const [key, value] of Object.entries(given)) {
        if (value.trim()) set[key] = value;
        else delete merged[normalText(key)];
      }
      const { kept, problems: found } = checkTranslations(page, set);
      problems.push(...found.map((p) => `${LANGUAGES[lang]}: ${p}`));
      ignored += Object.keys(set).length - Object.keys(kept).length - found.length;
      Object.assign(merged, kept);
      if (Object.keys(merged).length) texts[lang] = { ...merged };
      else delete texts[lang];
    }
    if (problems.length) {
      throw new UserError(`The translations were not saved:\n- ${problems.join('\n- ')}`, 'invalid', 'dashboard.texts_invalid', { p1: problems.join('\n- ') });
    }
    // Both said, so the save does not keep the draft's: no texts (an empty record) takes them all out.
    const saved = await this.save({ name: slug, doc: { ...doc, language, texts }, source, baseVersion: current.version.number });
    return { ...saved, ignored };
  }

  /**
   * The latest draft's texts put in `lang` by the team's model (translate.ts,
   * given by the caller), as a new draft: those it has no translation of yet,
   * or all of them. What the model gives that would break the page is left
   * out (skipped says how many).
   */
  async translate(
    slug: string,
    lang: Language,
    options: { all?: boolean | undefined; baseVersion?: number | undefined },
    translator: (who: Principal, request: { from: Language; to: Language; title: string; texts: PageText[] }) => Promise<Translations>,
  ) {
    const current = await this.#latestDraft(slug);
    if (options.baseVersion !== undefined) this.#checkBase(slug, current.version.number, options.baseVersion);
    const written = await this.writtenIn(current.doc);
    if (lang === written) {
      throw new UserError(`The page is written in ${LANGUAGES[written]}: it needs no translation into it.`, 'invalid', 'dashboard.texts_written', { p1: LANGUAGES[written] });
    }
    const page = pageTexts(current.doc, await this.#textAttributes());
    const have = current.doc.texts?.[lang] ?? {};
    const todo = options.all ? page : page.filter((p) => !Object.hasOwn(have, p.text));
    if (!todo.length) return { name: slug, status: 'unchanged' as const, version: current.version.number, translated: 0, skipped: 0 };
    const got = await translator(this.#who, { from: written, to: lang, title: current.doc.title, texts: todo });
    const { kept } = checkTranslations(page, got);
    const saved = await this.setTexts(slug, { texts: { [lang]: kept } }, current.version.number, 'web');
    return { name: slug, status: saved.status, version: saved.version, translated: Object.keys(kept).length, skipped: todo.length - Object.keys(kept).length };
  }

  /**
   * Saves an earlier version as the new draft. The versions in between stay
   * in the history. With baseVersion, only on top of that draft.
   */
  async revert(slug: string, version: number, baseVersion?: number) {
    const v = await this.version(slug, version);
    if (baseVersion !== undefined) this.#checkBase(slug, v.draft_version, baseVersion);
    return this.save({ name: slug, doc: v.doc, source: 'web', ...(baseVersion !== undefined ? { baseVersion } : {}) });
  }

  /**
   * A change a person made by touching the dashboard: a text, a block's place
   * or width, a copy or a removal. It is made on the draft the person was
   * looking at. When someone saved a newer draft since (another person, the
   * assistant), it is made on that one instead, as long as it touches nothing
   * they changed: several people edit the same draft at once. When it does,
   * nothing is saved and the error says who changed which block; with
   * `force`, the change is made anyway, over theirs.
   */
  async touch(name: string, edit: TouchEdit, baseVersion: number, copyLabel: string, force = false) {
    // A save in between (two people at the same moment) makes it try again on the newest draft.
    for (let attempt = 0; ; attempt += 1) {
      const current = await this.#latestDraft(name);
      // A base newer than the draft is not one a retry finds: the page was read from somewhere else.
      if (current.version.number < baseVersion) throw this.#stale(name, current.version.number, baseVersion);
      try {
        if (current.version.number === baseVersion) return await this.#touchOn(name, current.doc, edit, baseVersion, copyLabel);
        const base = await this.version(name, baseVersion);
        return await this.#touchOver(name, base.doc, current.doc, current.version.number, edit, baseVersion, copyLabel, force);
      } catch (err) {
        if (attempt < 2 && err instanceof UserError && err.code === 'dashboard.stale') continue;
        throw err;
      }
    }
  }

  /** A touch on the draft it was made on. */
  async #touchOn(name: string, doc: DashboardDoc, edit: TouchEdit, baseVersion: number, copyLabel: string) {
    const current = { doc };
    if (edit.op === 'look') {
      const { look: _old, ...rest } = current.doc;
      const { design } = edit.look;
      const drawnWith = await resolveDesign(this.#s.db, this.#who.teamId, design);
      // A system the organization does not have (or no longer has) is not saved.
      if (design && design !== PLATFORM_SYSTEM && drawnWith?.id !== design) {
        throw new UserError(`There is no design system "${design}".`, 'not_found', 'design.not_found', { p1: design });
      }
      const look = lookWithoutDefaults(edit.look, drawnWith !== null);
      return this.save({ name, doc: look ? { ...rest, look } : rest, source: 'web', baseVersion });
    }
    if (edit.op === 'assumptions') {
      const { assumptions: _old, ...rest } = current.doc;
      const keep = (current.doc.assumptions ?? []).filter((a) => edit.keep.includes(a));
      return this.save({ name, doc: keep.length ? { ...rest, assumptions: keep } : rest, source: 'web', baseVersion });
    }
    const page = edit.op === 'insert' ? withSource(current.doc, edit.source) : current.doc;
    const html = applyTouchEdit(page.html, edit, copyLabel);
    return this.save({ name, doc: { ...page, html }, source: 'web', baseVersion });
  }

  /** A touch made on an older draft, made on the newest one when it touches nothing changed since. */
  async #touchOver(name: string, base: DashboardDoc, current: DashboardDoc, now: number, edit: TouchEdit, baseVersion: number, copyLabel: string, force: boolean) {
    if (edit.op === 'assumptions') {
      // Those this person checked go; any added since stay.
      const checked = (base.assumptions ?? []).filter((a) => !edit.keep.includes(a));
      return this.#touchOn(name, current, { op: 'assumptions', keep: (current.assumptions ?? []).filter((a) => !checked.includes(a)) }, now, copyLabel);
    }
    if (edit.op === 'look') {
      if (!force && JSON.stringify(base.look ?? null) !== JSON.stringify(current.look ?? null)) throw await this.#conflict(name, baseVersion, now, null, false);
      return this.#touchOn(name, current, edit, now, copyLabel);
    }
    const done = rebaseTouchEdit(edit, base.html, current.html, copyLabel, force);
    if ('conflict' in done) throw await this.#conflict(name, baseVersion, now, done.conflict.block, done.conflict.gone);
    const doc = edit.op === 'insert' ? withSource(current, edit.source) : current;
    return this.save({ name, doc: { ...doc, html: done.html }, source: 'web', baseVersion: now });
  }

  /**
   * A window with the draft open says it is still there (every few seconds),
   * whether its person edits and which block they work on. The answer is the
   * newest draft version, who saved it, and who else has the draft open now:
   * how a page notices changes made elsewhere and shows who is editing what.
   * Only people who can edit the dashboard take part.
   */
  async presence(name: string, input: { client: string; editing: boolean; block?: string | null | undefined; gone?: boolean }) {
    const d = await this.#find(name);
    if (!d || !this.canEdit(d)) throw new UserError(`There is no dashboard "${name}" that you can edit in this team.`, 'not_found', 'dashboard.not_found', { p1: name });
    const client = input.client.slice(0, 64);
    const db = this.#s.db;
    if (input.gone) {
      await db.query('DELETE FROM dashboard_presence WHERE dashboard_id = $1 AND client = $2 AND user_id = $3', [d.id, client, this.#who.userId]);
    } else {
      const block = input.editing && typeof input.block === 'string' && input.block.trim() ? input.block.trim().slice(0, 60) : null;
      await db.query(
        `INSERT INTO dashboard_presence (dashboard_id, client, user_id, editing, block) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (dashboard_id, client) DO UPDATE SET editing = EXCLUDED.editing, block = EXCLUDED.block, seen_at = now()
          WHERE dashboard_presence.user_id = EXCLUDED.user_id`,
        [d.id, client, this.#who.userId, input.editing, block],
      );
    }
    // One read for the rest, every few seconds per window: who saved the newest draft, and each other person whose
    // window was heard from lately, once, editing if any window of theirs is, with the block they work on. Windows
    // that went quiet are left out here and deleted by the hourly sweep (housekeeping.ts).
    const [row] = await db.query<{
      name: string | null;
      source: string | null;
      author_id: string | null;
      created_at: Date | string | null;
      others: { user_id: string; name: string; editing: boolean; block: string | null }[] | string;
    }>(
      `SELECT u.name, v.source, v.author_id, v.created_at,
              (SELECT coalesce(json_agg(o ORDER BY o.name), '[]'::json) FROM (
                 SELECT p.user_id, pu.name, bool_or(p.editing) AS editing, max(p.block) FILTER (WHERE p.editing) AS block
                   FROM dashboard_presence p JOIN users pu ON pu.id = p.user_id
                  WHERE p.dashboard_id = $1 AND p.user_id <> $3 AND p.seen_at >= now() - interval '${PRESENCE_SECONDS} seconds'
                  GROUP BY p.user_id, pu.name) o) AS others
         FROM (SELECT 1) one
         LEFT JOIN dashboard_versions v ON v.dashboard_id = $1 AND v.version = $2
         LEFT JOIN users u ON u.id = v.author_id`,
      [d.id, d.draft_version, this.#who.userId],
    );
    const others = typeof row?.others === 'string' ? (JSON.parse(row.others) as Exclude<typeof row.others, string>) : (row?.others ?? []);
    const latest = row?.created_at ? { name: row.name, source: row.source ?? '', author_id: row.author_id, created_at: row.created_at } : undefined;
    return {
      draft_version: d.draft_version,
      // Who saved the newest draft: this person (in another window, say), or someone else.
      saved_by: latest
        ? { name: latest.name, mine: latest.author_id === this.#who.userId, assistant: latest.source === 'ai', at: new Date(latest.created_at).toISOString() }
        : null,
      people: others.map((o) => ({ id: o.user_id, name: o.name, editing: o.editing, block: o.block })),
    };
  }

  /** Who changed the draft after `base`, for a change of theirs that stands in the way. */
  async #conflict(name: string, base: number, now: number, block: string | null, gone: boolean): Promise<UserError> {
    const d = await this.#find(name);
    // Whoever saved the versions since (the person who asked, for the assistant's), newest first.
    const rows = d
      ? await this.#s.db.query<{ name: string | null }>(
          `SELECT u.name FROM dashboard_versions v LEFT JOIN users u ON u.id = v.author_id
            WHERE v.dashboard_id = $1 AND v.version > $2 AND v.version <= $3 ORDER BY v.version DESC`,
          [d.id, base, now],
        )
      : [];
    const who = [...new Set(rows.map((r) => r.name).filter((n): n is string => Boolean(n)))].join(', ') || '?';
    if (!block) {
      return new UserError(`Nothing was saved: ${who} changed the look of the page meanwhile. Look at their change, or keep yours over it.`, 'invalid', 'dashboard.conflict_look', {
        p1: who,
        p2: now,
      });
    }
    if (gone) return new UserError(`Nothing was saved: ${who} removed the block "${block}" meanwhile.`, 'invalid', 'dashboard.conflict_gone', { p1: who, p2: block, p3: now });
    return new UserError(`Nothing was saved: ${who} changed the block "${block}" meanwhile. Look at their change, or keep yours over it.`, 'invalid', 'dashboard.conflict', {
      p1: who,
      p2: block,
      p3: now,
    });
  }

  /** The team's regional settings, with the page's own currency when it sets one. */
  async regionOf(doc: Pick<DashboardDoc, 'currency'>): Promise<Region> {
    const region = await teamRegion(this.#s, this.#who.teamId);
    return doc.currency ? { ...region, currency: doc.currency } : region;
  }

  /** The design system the page is drawn with: the one its look names, else the team's; null for the platform's look. */
  designOf(doc: Pick<DashboardDoc, 'look'>): Promise<ResolvedDesign | null> {
    return resolveDesign(this.#s.db, this.#who.teamId, doc.look?.design);
  }

  // ---- keeping the list tidy -------------------------------------------------------

  /** Takes a dashboard out of the lists. It keeps its versions and can be restored. */
  async archive(slug: string) {
    const d = await this.#manageable(slug);
    if (d.archived_at === null) {
      await this.#s.db.query('UPDATE dashboards SET archived_at = now(), archived_by = $2 WHERE id = $1', [d.id, this.#who.userId]);
    }
    return { name: d.slug, title: d.title };
  }

  async restore(slug: string) {
    const d = await this.#manageable(slug);
    await this.#s.db.query('UPDATE dashboards SET archived_at = NULL, archived_by = NULL, updated_at = now() WHERE id = $1', [d.id]);
    return { name: d.slug, title: d.title };
  }

  /** Deletes an archived dashboard and its versions for good. Conversations about it stay, without it. */
  async remove(slug: string) {
    const d = await this.#manageable(slug);
    if (d.archived_at === null) {
      throw new UserError(`Archive "${d.slug}" before deleting it.`, 'invalid', 'dashboard.not_archived', { p1: d.slug });
    }
    if (!this.canDelete(d)) {
      throw new UserError(`Only its owner or a team lead can delete "${d.slug}".`, 'forbidden', 'dashboard.cannot_delete', { p1: d.slug });
    }
    await this.#s.db.transaction(async (tx) => {
      await tx.query('DELETE FROM conversation_changes WHERE dashboard_id = $1', [d.id]);
      await tx.query('UPDATE conversations SET dashboard_id = NULL WHERE dashboard_id = $1', [d.id]);
      await tx.query('DELETE FROM dashboard_versions WHERE dashboard_id = $1', [d.id]);
      await tx.query('DELETE FROM dashboards WHERE id = $1', [d.id]);
    });
    return { name: d.slug, title: d.title };
  }

  /**
   * A private copy for the caller: of the latest draft when they can edit the
   * dashboard, else of the published version. Its own history starts at version 1.
   */
  async duplicate(slug: string, input: { name?: string | undefined; copyLabel: string }) {
    const d = await this.#visible(slug);
    const source = await this.get(slug, this.canView(d, 'draft') ? 'draft' : 'published');
    const name = input.name ?? (await this.#freeName(`${d.slug}-copy`));
    if (await this.#find(name)) throw nameTaken(name);
    const label = input.copyLabel.trim().slice(0, 20) || 'copy';
    const title = `${source.doc.title.slice(0, 117 - label.length).trimEnd()} (${label})`;
    const saved = await this.save({ name, doc: { ...source.doc, title }, area: d.area_slug ?? undefined, source: 'web' });
    // Its images go with it, under the ids its page names.
    const copy = await this.#find(name);
    if (copy) await copyAssets(this.#s.db, d.id, copy.id);
    return { name, title, version: saved.version, from: d.slug };
  }

  // ---- images -----------------------------------------------------------------

  /** The images uploaded to a dashboard, for those who may change it. */
  async assets(slug: string): Promise<AssetInfo[]> {
    const d = await this.#editable(slug);
    const used = await this.#assetsInUse(d);
    const own = (await listAssets(this.#s.db, d.id)).map((a) => ({ ...a, used: used.has(a.id) }));
    // The logo of the design its draft is drawn with, to pick as any image: it is the design system's, never removed here.
    const [draft] = await this.#s.db.query<{ design: string | null; html: string | null }>(
      "SELECT doc->'look'->>'design' AS design, doc->>'html' AS html FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2",
      [d.id, d.draft_version],
    );
    const logo = await designLogo(this.#s.db, this.#who.teamId, draft?.design ?? undefined);
    if (!logo) return own;
    const mime = /^data:([^;]+);/.exec(logo.url)?.[1] ?? 'image/png';
    return [...own, { id: LOGO_ASSET, name: logo.name, mime, size: logo.size, created_at: new Date(0).toISOString(), used: showsLogo(draft?.html ?? ''), design: true }];
  }

  /** The images the latest draft or the published version shows: taking one away would leave its place empty. */
  async #assetsInUse(d: { id: string; draft_version: number; published_version: number | null }): Promise<Set<string>> {
    const rows = await this.#s.db.query<{ html: string | null }>(
      "SELECT doc->>'html' AS html FROM dashboard_versions WHERE dashboard_id = $1 AND version = ANY($2::int[])",
      [d.id, [d.draft_version, ...(d.published_version === null ? [] : [d.published_version])]],
    );
    return new Set(rows.flatMap((r) => assetIdsIn(r.html ?? '')));
  }

  /** Keeps an image for a dashboard the person may change; the same image again is the one it has. */
  async addAsset(slug: string, fileName: string, bytes: Uint8Array): Promise<AssetInfo> {
    const d = await this.#editable(slug);
    this.#assertActive(d);
    return addAsset(this.#s.db, d.id, this.#who.userId, fileName, bytes);
  }

  /**
   * Takes an image away. Not one the latest draft or the published version shows: take it off the page first. An
   * earlier version brought back that showed it draws its place empty, with a note for its editors.
   */
  async removeAsset(slug: string, id: string): Promise<{ removed: boolean }> {
    const d = await this.#editable(slug);
    if ((await this.#assetsInUse(d)).has(id)) {
      throw new UserError('The page shows this image (its draft or its published version): take it off the page first.', 'invalid', 'asset.in_use');
    }
    return { removed: await removeAsset(this.#s.db, d.id, id) };
  }

  /** The images a version's page shows, as data: addresses, for whoever sees the dashboard; its design system's logo as "logo". */
  async assetsOf(slug: string, doc: Pick<DashboardDoc, 'html' | 'look'>): Promise<Record<string, string>> {
    const ids = assetIdsIn(doc.html);
    const logo = showsLogo(doc.html);
    if (!ids.length && !logo) return {};
    const d = await this.#visible(slug);
    const urls = ids.length ? await assetUrls(this.#s.db, d.id, ids) : (Object.create(null) as Record<string, string>);
    if (logo) {
      const found = await designLogo(this.#s.db, this.#who.teamId, doc.look?.design);
      if (found) urls[LOGO_ASSET] = found.url;
    }
    return urls;
  }

  /** Files a dashboard under another area of the team, or under none. */
  async move(slug: string, area: string | null) {
    const d = await this.#editable(slug);
    this.#assertActive(d);
    this.#checkMove(d, area);
    const areaId = area === null ? null : await this.#areaId(area);
    await this.#s.db.query('UPDATE dashboards SET area_id = $2, updated_at = now() WHERE id = $1', [d.id, areaId ?? null]);
    return { name: d.slug, area };
  }

  /**
   * A dashboard published for its area is seen by that area: another area changes who sees it, so it takes the
   * right to publish for an area (not a viewer granted edit), and it cannot leave every area while published so.
   * area: the slug it goes to, null for no area, undefined when it stays.
   */
  #checkMove(d: DashboardRow, area: string | null | undefined) {
    if (area === undefined || d.visibility !== 'area' || area === d.area_slug) return;
    if (area === null) {
      throw new UserError(`"${d.slug}" is published for its area: publish it for the team or privately before taking it out of its area.`, 'invalid', 'dashboard.area_published', { p1: d.slug });
    }
    if (!this.canPublish(d, 'area')) {
      throw new UserError(`Moving "${d.slug}" changes who sees it, as it is published for its area: an editor or a lead who can edit it moves it.`, 'forbidden', 'dashboard.cannot_move', { p1: d.slug });
    }
  }

  /** The team's areas, to file dashboards under. */
  async areas() {
    const rows = await this.#s.db.query<{ slug: string; name: string }>('SELECT slug, name FROM areas WHERE team_id = $1 ORDER BY name', [this.#who.teamId]);
    return rows.map((r) => ({ id: r.slug, name: r.name }));
  }

  /** A dashboard whose links the caller manages: one they can edit, published and not archived. */
  async forSharing(slug: string): Promise<{ id: string; name: string; title: string }> {
    const d = await this.#editable(slug);
    this.#assertActive(d);
    if (d.published_version === null) {
      throw new UserError(`Publish "${d.slug}" first: a link shows the published version.`, 'invalid', 'share.unpublished', { p1: d.slug });
    }
    return { id: d.id, name: d.slug, title: d.title };
  }

  /**
   * A dashboard whose links the caller lists and revokes: archived too. Archiving
   * closes its links until it is restored, and restoring opens them all again, so
   * a leaked one must be revocable while the dashboard is archived.
   */
  async forLinks(slug: string): Promise<{ id: string; name: string }> {
    const d = await this.#editable(slug);
    return { id: d.id, name: d.slug };
  }

  /**
   * A version of a dashboard the person may change, as a bundle of files takes it: its page, and for the
   * published one the dataset versions it was published with (null: the latest).
   */
  async forExport(slug: string, kind: VersionKind): Promise<{ id: string; name: string; version: number; doc: DashboardDoc; pins: DatasetPins | null }> {
    const d = await this.#editable(slug);
    const { dashboard, pins } = await this.#load(slug, kind);
    return { id: d.id, name: d.slug, version: dashboard.version.number, doc: dashboard.doc, pins };
  }

  /**
   * Where a bundle would go under this name: nothing yet, a dashboard the person may change (its latest
   * draft, to compare with and to save over), or one they may not, whose name the import cannot take.
   */
  async importTarget(name: string): Promise<{ exists: false } | { exists: true; editable: false } | { exists: true; editable: true; version: number; doc: DashboardDoc; archived: boolean }> {
    const d = await this.#find(name);
    if (!d) return { exists: false };
    if (!this.canEdit(d)) return { exists: true, editable: false };
    const rows = await this.#s.db.query<{ doc: DashboardDoc }>('SELECT doc FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2', [d.id, d.draft_version]);
    return { exists: true, editable: true, version: d.draft_version, doc: rows[0]!.doc, archived: d.archived_at !== null };
  }

  /** A dashboard the caller can edit; one they can only see says so, and one they cannot see looks missing. */
  async #editable(slug: string): Promise<DashboardRow> {
    const d = await this.#visible(slug);
    if (!this.canEdit(d)) throw new UserError(`You cannot edit "${slug}".`, 'forbidden', 'dashboard.cannot_edit', { p1: slug });
    return d;
  }

  /** A dashboard the caller can archive, restore or (see canDelete) delete. */
  async #manageable(slug: string): Promise<DashboardRow> {
    const d = await this.#visible(slug);
    if (!this.canManage(d)) throw new UserError(`You cannot edit "${slug}".`, 'forbidden', 'dashboard.cannot_edit', { p1: slug });
    return d;
  }

  /** A name no dashboard of the team has: the base, then the base with -2, -3…, within the 60 characters a name may have. */
  freeName(base: string): Promise<string> {
    return this.#freeName(base);
  }

  /**
   * The page made outside the platform a dashboard draws, with every file, to
   * draw it on the server; null for a dashboard of blocks. Open: a lead allowed it.
   */
  async pageOf(doc: Pick<DashboardDoc, 'page'>): Promise<{ entry: string; files: PageFile[]; open: boolean } | null> {
    if (!doc.page) return null;
    const info = await bundleInfo(this.#s.db, doc.page.bundle, this.#who.teamId);
    if (!info) return null;
    return { entry: info.entry, files: await bundleFiles(this.#s.db, info.id), open: info.approved };
  }

  async #freeName(base: string): Promise<string> {
    // The team's names that start as any candidate does, in one read: a suffix shortens the base by at most 10 characters.
    const stem = base.slice(0, 50).replace(/-+$/, '').replace(/[\\%_]/g, '\\$&');
    const taken = new Set(
      (await this.#s.db.query<{ slug: string }>('SELECT slug FROM dashboards WHERE team_id = $1 AND slug LIKE $2', [this.#who.teamId, `${stem}%`])).map((r) => r.slug),
    );
    for (let i = 1; ; i++) {
      const suffix = i === 1 ? '' : `-${i}`;
      const name = `${base.slice(0, 60 - suffix.length).replace(/-+$/, '')}${suffix}`;
      if (!taken.has(name)) return name;
    }
  }

  /**
   * Publishes the draft the person reviewed (version), for the owner only, its
   * area or the whole team. If a newer draft was saved since, nothing is published:
   * the person would ship changes they never saw.
   */
  async publish(name: string, visibility: Visibility, version: number) {
    const d = await this.#visible(name);
    this.#assertActive(d);
    if (!this.canPublish(d, visibility)) {
      throw visibility === 'private'
        ? new UserError('Only the owner can keep a dashboard private.', 'forbidden', 'dashboard.private_owner')
        : visibility === 'area' && !d.area_slug
          ? new UserError('Put the dashboard in an area before publishing it for an area.', 'forbidden', 'dashboard.publish_no_area')
          : new UserError(
              `Publishing for the ${visibility === 'area' ? 'area' : 'team'} needs the editor or lead role in this team and the right to edit this dashboard.`,
              'forbidden',
              visibility === 'area' ? 'dashboard.publish_area_role' : 'dashboard.publish_team_role',
            );
    }
    // A published page draws the approved version of the team's components: one still waiting would show otherwise.
    if (Number.isInteger(version) && version >= 1 && version <= d.draft_version) {
      const reviewed = await this.#s.db.query<{ html: string; bundle: string | null }>(
        "SELECT doc->>'html' AS html, doc->'page'->>'bundle' AS bundle FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2",
        [d.id, version],
      );
      // A page made outside shows people their data, read as them: a lead looks at its code before anyone but its editors sees it.
      const bundle = reviewed[0]?.bundle;
      if (bundle && !(await bundleInfo(this.#s.db, bundle, this.#who.teamId))?.approved) {
        throw new UserError(
          'It cannot be published yet: a team lead must allow the page’s files first (Edit › Page › Allow it).',
          'invalid',
          'page.publish_unallowed',
        );
      }
      const waiting = reviewed[0] ? await this.#own.publishProblems(reviewed[0].html) : [];
      if (waiting.length) {
        throw new UserError(`It cannot be published yet: ${waiting.join('; ')}. A lead reviews it in the team's settings, under Components.`, 'invalid', 'dashboard.components_pending', {
          p1: waiting.join('; '),
        });
      }
    }
    const rows = await this.#s.db.transaction(async (tx) => {
      // One statement: the draft is published only while it is still the one reviewed.
      const published = await tx.query<{ published_version: number }>(
        `UPDATE dashboards SET published_version = draft_version, visibility = $2, updated_at = now()
          WHERE id = $1 AND draft_version = $3 AND archived_at IS NULL
          RETURNING published_version`,
        [d.id, visibility, version],
      );
      // It reads the datasets as they are now, as the draft did, until it is published again,
      // whatever their queries become. Publishing the same version again moves it to their latest.
      if (published[0]) {
        await tx.query(PIN_DATASETS, [d.id, published[0].published_version]);
        await pinBases(tx, d.id, published[0].published_version);
      }
      return published;
    });
    if (!rows[0]) {
      const now = await this.#find(name);
      if (now) this.#assertActive(now);
      throw this.#stale(name, now?.draft_version ?? d.draft_version, version);
    }
    // The team's channels that hear of it: only what the whole team may read.
    if (visibility === 'team') {
      await channelEvent(this.#s.db, {
        teamId: this.#who.teamId,
        event: 'dashboard.published',
        href: `/d/${encodeURIComponent(d.slug)}`,
        subject: { who: this.#who.userName, title: d.title, version: String(rows[0].published_version) },
        dashboard: d.slug,
      });
    }
    return { name, visibility, version: rows[0].published_version };
  }

  // ---- access -----------------------------------------------------------------

  #mustShare(d: DashboardRow) {
    if (!this.canShare(d)) {
      throw new UserError(`Only the owner of "${d.slug}" or a lead of the team can change who sees and edits it.`, 'forbidden', 'dashboard.share_forbidden', { p1: d.slug });
    }
  }

  /**
   * Who sees and edits a dashboard, for its owner and the team's leads: its
   * visibility, who may edit, the people granted access, and every member of
   * the team with what they can do with it and why.
   */
  async access(name: string) {
    const d = await this.#visible(name);
    this.#mustShare(d);
    return {
      name: d.slug,
      visibility: d.visibility,
      edit_policy: d.edit_policy,
      area: d.area_slug ? { id: d.area_slug, name: d.area_name } : null,
      owner: d.owner_name,
      // A lead may manage someone else's private dashboard (its owner left): the panel names the owner.
      mine: this.#isOwner(d),
      published: d.published_version !== null && d.archived_at === null,
      members: (await this.#members(d)).map(({ user_id: _, ...m }) => m),
    };
  }

  /**
   * The members of the team who see a dashboard's published version (none
   * while it is unpublished), for those who can see it themselves.
   */
  async audience(name: string): Promise<{ user_id: string; email: string; name: string }[]> {
    const d = await this.#visible(name);
    if (d.published_version === null || d.archived_at !== null) return [];
    return (await this.#members(d)).filter((m) => m.sees).map((m) => ({ user_id: m.user_id, email: m.email, name: m.name }));
  }

  /**
   * The members of the team who open the dashboard, as get() decides for each: its published version, or its draft
   * as those who change it do (sees_draft: those who change it, or look after it). Worked out for all of them in one query.
   */
  async readers(name: string): Promise<{ user_id: string; email: string; name: string; sees_draft: boolean }[]> {
    const d = await this.#visible(name);
    return (await this.#members(d)).flatMap((m) => {
      // A lead takes over a dashboard whose owner left the team.
      const ownerLeft = d.owner_gone && m.role === 'lead';
      const manages = m.edits || ownerLeft;
      const sees = d.archived_at !== null ? manages : manages || (d.published_version !== null && (m.sees || ownerLeft));
      return sees ? [{ user_id: m.user_id, email: m.email, name: m.name, sees_draft: manages }] : [];
    });
  }

  /**
   * A published dashboard as scheduled deliveries need it: its id, and what
   * the person asking may do. Scheduling (sending it to people by email) is
   * for those who edit it with the editor or lead role, as publishing is;
   * changing anyone's schedule, for its owner and the team's leads.
   */
  async forSchedules(name: string) {
    const d = await this.#visible(name);
    return {
      id: d.id,
      name: d.slug,
      title: d.title,
      published: d.published_version !== null && d.archived_at === null,
      can_schedule: this.canEdit(d) && this.#who.role !== 'viewer',
      // Sees the published version: may have it sent to themselves.
      can_read: this.canView(d, 'published'),
      can_manage_all: this.canShare(d),
      visibility: d.visibility,
    };
  }

  /** Every member of the team, with what they can do with a dashboard. */
  async #members(d: DashboardRow) {
    const members = await this.#s.db.query<{ user_id: string; email: string; name: string; role: Role; in_area: boolean; grant: 'view' | 'edit' | null }>(
      `SELECT u.id AS user_id, u.email, u.name, m.role,
              EXISTS (SELECT 1 FROM area_members am JOIN dashboards x ON x.area_id = am.area_id WHERE x.id = $2 AND am.user_id = u.id) AS in_area,
              (SELECT CASE WHEN g.can_edit THEN 'edit' ELSE 'view' END FROM dashboard_access g WHERE g.dashboard_id = $2 AND g.user_id = u.id) AS "grant"
         FROM team_members m JOIN users u ON u.id = m.user_id
        WHERE m.team_id = $1 AND u.kind = 'person'
        ORDER BY lower(u.name), u.email`,
      [this.#who.teamId, d.id],
    );
    return members.map((m) => {
      const facts: AccessFacts = { visibility: d.visibility, edit_policy: d.edit_policy, owner: m.user_id === d.owner_id, role: m.role, in_area: m.in_area, grant: m.grant };
      return {
        user_id: m.user_id,
        email: m.email,
        name: m.name,
        role: m.role,
        owner: facts.owner,
        in_area: m.in_area,
        grant: m.grant,
        sees: seesPublished(facts),
        edits: edits(facts),
      };
    });
  }

  /**
   * Changes who edits it (edit_policy) and who is granted access (grants, the
   * whole list: each member's email and whether they may edit). People must be
   * members of the team; the owner needs no grant.
   */
  async setAccess(name: string, input: { editPolicy?: unknown; grants?: unknown; before?: unknown }) {
    const d = await this.#visible(name);
    this.#assertActive(d);
    this.#mustShare(d);
    const policy = input.editPolicy;
    if (policy !== undefined && policy !== 'role' && policy !== 'listed') {
      throw new UserError('edit_policy must be role or listed.', 'invalid', 'dashboard.bad_edit_policy');
    }
    let grants: { email: string; canEdit: boolean }[] | undefined;
    const granted: string[] = [];
    if (input.grants !== undefined) {
      if (!Array.isArray(input.grants) || input.grants.length > 500) throw new UserError('grants must be a list of people.', 'invalid', 'dashboard.bad_grants');
      grants = input.grants.map((g) => {
        const r = (g ?? {}) as Record<string, unknown>;
        if (typeof r['email'] !== 'string' || !r['email'].trim()) throw new UserError('Each grant needs the email of a member of the team.', 'invalid', 'dashboard.bad_grants');
        return { email: r['email'].trim().toLowerCase(), canEdit: r['can_edit'] === true };
      });
    }
    const read = input.before === undefined ? undefined : accessOf(input.before);
    await this.#s.db.transaction(async (tx) => {
      // One change of access at a time; one made on what someone else has changed since is refused, not merged.
      const [row] = await tx.query<{ edit_policy: string }>('SELECT edit_policy FROM dashboards WHERE id = $1 FOR UPDATE', [d.id]);
      if (read) {
        const now = await tx.query<{ email: string; can_edit: boolean }>(
          'SELECT lower(u.email) AS email, a.can_edit FROM dashboard_access a JOIN users u ON u.id = a.user_id WHERE a.dashboard_id = $1',
          [d.id],
        );
        const key = (list: { email: string; can_edit: boolean }[]) => list.map((g) => `${g.email}:${g.can_edit}`).sort().join(',');
        if (row?.edit_policy !== read.editPolicy || key(now) !== key(read.grants)) {
          throw new UserError('Someone changed who has access to this dashboard since you opened it. See what they set, then save again.', 'invalid', 'dashboard.access_stale');
        }
      }
      if (policy !== undefined) await tx.query('UPDATE dashboards SET edit_policy = $2, updated_at = now() WHERE id = $1', [d.id, policy]);
      if (!grants) return;
      const found = await tx.query<{ id: string; email: string }>(
        `SELECT u.id, u.email FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1 AND u.email = ANY($2::text[])`,
        [this.#who.teamId, grants.map((g) => g.email)],
      );
      const byEmail = new Map(found.map((r) => [r.email, r.id]));
      const strangers = grants.filter((g) => !byEmail.has(g.email)).map((g) => g.email);
      if (strangers.length) {
        throw new UserError(`Not members of this team: ${strangers.join(', ')}.`, 'invalid', 'dashboard.grant_not_member', { p1: strangers.join(', ') });
      }
      const before = new Set((await tx.query<{ user_id: string }>('SELECT user_id FROM dashboard_access WHERE dashboard_id = $1', [d.id])).map((r) => r.user_id));
      await tx.query('DELETE FROM dashboard_access WHERE dashboard_id = $1', [d.id]);
      for (const g of grants) {
        const userId = byEmail.get(g.email)!;
        // The owner sees and edits it anyway.
        if (userId === d.owner_id) continue;
        if (!before.has(userId)) granted.push(userId);
        await tx.query(
          'INSERT INTO dashboard_access (dashboard_id, user_id, can_edit, granted_by) VALUES ($1, $2, $3, $4) ON CONFLICT (dashboard_id, user_id) DO UPDATE SET can_edit = EXCLUDED.can_edit',
          [d.id, userId, g.canEdit, this.#who.userId],
        );
      }
    });
    // Those given it now are told, in the bell.
    if (granted.length) {
      await notify(this.#s.db, { userIds: granted, teamId: this.#who.teamId, kind: 'dashboard.shared', by: this.#who.userId, subject: { href: `/d/${encodeURIComponent(d.slug)}`, who: this.#who.userName, title: d.title } });
    }
    return this.access(name);
  }

  /** The name of a dashboard of the team by its id, while the person asking can see it; null otherwise. */
  async nameIfVisible(id: string): Promise<string | null> {
    const rows = await this.#s.db.query<DashboardRow>(`${selectFor('$3')} WHERE d.team_id = $1 AND d.id = $2`, [this.#who.teamId, id, this.#who.userId]);
    const d = rows[0];
    return d && (this.canView(d, 'published') || this.canView(d, 'draft')) ? d.slug : null;
  }

  // ---- data -------------------------------------------------------------------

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
    const translations = options.lang && options.lang !== (await this.writtenIn(dashboard.doc)) ? dashboard.doc.texts?.[options.lang] : undefined;
    const tr = (s: string) => (translations && Object.hasOwn(translations, normalText(s)) ? translations[normalText(s)]! : s);
    const headers = Object.fromEntries(Object.entries(entry.headers ?? {}).map(([column, title]) => [column, tr(title)]));
    return { label: entry.label ? tr(entry.label) : drillName, headers, ...result };
  }
}
