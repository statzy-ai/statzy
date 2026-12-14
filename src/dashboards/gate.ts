import type { Principal } from '../auth.js';
import type { Db } from '../db.js';
import { UserError } from '../errors.js';
import { edits, seesPublished, type AccessFacts, type EditPolicy, type Visibility } from './access.js';
import type { VersionKind } from './service.js';

/**
 * A dashboard of the active team as the person asking finds it, and what they may do with it: see its draft or its
 * published version, edit, share, publish, archive or delete it. The Dashboards service and its parts (its data
 * path, its publishing) ask one gate, so the rules are written once.
 */

export interface DashboardRow {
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

/** A dashboard's area as the API sends it: its slug and name come from one join, and an area always has a name. */
export const areaOf = (d: Pick<DashboardRow, 'area_slug' | 'area_name'>) => (d.area_slug ? { id: d.area_slug, name: d.area_name ?? d.area_slug } : null);

/** Dashboards with what the person asking (the parameter `user`, such as $3) may do with each. */
export const selectFor = (user: string) => `SELECT d.id, d.team_id, d.slug, d.title, d.owner_id, u.name AS owner_name, d.visibility,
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

/** A draft that moved on since the person read it: nothing was saved, and what to do about it. */
export function staleDraft(name: string, draft: number, base: number): UserError {
  return new UserError(
    `Nothing was saved: the draft of "${name}" is now version ${draft}, not version ${base}. Someone saved it after you read it. Read it again with get_dashboard and make your change on version ${draft}.`,
    'invalid',
    'dashboard.stale',
    { p1: name, p2: draft, p3: base },
  );
}

export class DashboardGate {
  readonly #db: Db;
  readonly #who: Principal;

  constructor(db: Db, who: Principal) {
    this.#db = db;
    this.#who = who;
  }

  isOwner(d: DashboardRow) {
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
    return { visibility: d.visibility, edit_policy: d.edit_policy, owner: this.isOwner(d), role: this.#who.role, in_area: d.in_area, grant: d.my_access };
  }

  /**
   * Changing who sees and edits it: its owner, or a lead of the team for a team
   * or area dashboard or one whose owner left. A lead given access to someone's
   * private dashboard does not get to widen it.
   */
  canShare(d: DashboardRow): boolean {
    return this.isOwner(d) || (this.#who.role === 'lead' && d.visibility !== 'private') || this.ownerLeft(d);
  }

  /**
   * A lead looks after the dashboards of someone who left the team: a private
   * one would otherwise be out of everyone's reach.
   */
  ownerLeft(d: DashboardRow): boolean {
    return d.owner_gone && this.#who.role === 'lead';
  }

  /** Archiving and restoring: whoever can edit it, or a lead when its owner left the team. */
  canManage(d: DashboardRow): boolean {
    return this.canEdit(d) || this.ownerLeft(d);
  }

  canView(d: DashboardRow, kind: VersionKind): boolean {
    // Never published, archived or not: there is no published version to see.
    if (kind === 'published' && d.published_version === null) return false;
    // An archived dashboard is only seen by those who can restore it.
    if (d.archived_at !== null) return this.canManage(d);
    if (kind === 'published') return d.published_version !== null && (seesPublished(this.#facts(d)) || this.ownerLeft(d));
    return this.canManage(d);
  }

  /** Deleting for good: the owner, or a lead of the team for a team or area dashboard or one whose owner left. */
  canDelete(d: DashboardRow): boolean {
    return this.isOwner(d) || (d.visibility !== 'private' && this.#who.role === 'lead') || this.ownerLeft(d);
  }

  assertActive(d: DashboardRow) {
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
    if (visibility === 'private') return this.isOwner(d);
    if (visibility === 'area' && !d.area_slug) return false;
    return this.#who.role !== 'viewer';
  }

  // ---- finding ---------------------------------------------------------------

  async find(slug: string): Promise<DashboardRow | undefined> {
    const rows = await this.#db.query<DashboardRow>(`${selectFor('$3')} WHERE d.team_id = $1 AND d.slug = $2`, [this.#who.teamId, slug, this.#who.userId]);
    return rows[0];
  }

  /** A dashboard the caller may see. Others in the team look exactly like missing ones. */
  async visible(slug: string): Promise<DashboardRow> {
    const d = await this.find(slug);
    if (!d || !(this.canView(d, 'published') || this.canView(d, 'draft'))) {
      throw new UserError(`There is no dashboard "${slug}" that you can see in this team. Use list_dashboards.`, 'not_found', 'dashboard.not_found', { p1: slug });
    }
    return d;
  }

  /** A dashboard the caller can edit; one they can only see says so, and one they cannot see looks missing. */
  async editable(slug: string): Promise<DashboardRow> {
    const d = await this.visible(slug);
    if (!this.canEdit(d)) throw new UserError(`You cannot edit "${slug}".`, 'forbidden', 'dashboard.cannot_edit', { p1: slug });
    return d;
  }

  /** A dashboard the caller can archive, restore or (see canDelete) delete. */
  async manageable(slug: string): Promise<DashboardRow> {
    const d = await this.visible(slug);
    if (!this.canManage(d)) throw new UserError(`You cannot edit "${slug}".`, 'forbidden', 'dashboard.cannot_edit', { p1: slug });
    return d;
  }

  /** The name of a dashboard of the team by its id, while the person asking can see it; null otherwise. */
  async nameIfVisible(id: string): Promise<string | null> {
    const rows = await this.#db.query<DashboardRow>(`${selectFor('$3')} WHERE d.team_id = $1 AND d.id = $2`, [this.#who.teamId, id, this.#who.userId]);
    const d = rows[0];
    return d && (this.canView(d, 'published') || this.canView(d, 'draft')) ? d.slug : null;
  }
}
