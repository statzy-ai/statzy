import type { Role } from '../admin.js';
import type { Principal } from '../auth.js';
import { channelEvent } from '../channel-queue.js';
import type { Db } from '../db.js';
import { UserError } from '../errors.js';
import { notify } from '../notifications.js';
import { bundleInfo } from '../pages.js';
import { TeamComponents } from '../team-components.js';
import type { DatasetPins } from '../workspace.js';
import { edits, seesPublished, type AccessFacts, type Visibility } from './access.js';
import { areaOf, staleDraft, type DashboardGate, type DashboardRow } from './gate.js';

/**
 * Publishing a dashboard (the draft the person reviewed, for its owner, its area or the team, with the dataset
 * versions it reads pinned), and who sees and edits it: its edit policy, the people granted access, and every
 * member of the team with what they can do with it. The Dashboards service hands it its gate.
 */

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

export class DashboardPublishing {
  readonly #db: Db;
  readonly #who: Principal;
  readonly #gate: DashboardGate;

  constructor(o: { db: Db; who: Principal; gate: DashboardGate }) {
    this.#db = o.db;
    this.#who = o.who;
    this.#gate = o.gate;
  }

  /**
   * Publishes the draft the person reviewed (version), for the owner only, its
   * area or the whole team. If a newer draft was saved since, nothing is published:
   * the person would ship changes they never saw.
   */
  async publish(name: string, visibility: Visibility, version: number) {
    const d = await this.#gate.visible(name);
    this.#gate.assertActive(d);
    if (!this.#gate.canPublish(d, visibility)) {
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
      const reviewed = await this.#db.query<{ html: string; bundle: string | null }>(
        "SELECT doc->>'html' AS html, doc->'page'->>'bundle' AS bundle FROM dashboard_versions WHERE dashboard_id = $1 AND version = $2",
        [d.id, version],
      );
      // A page made outside shows people their data, read as them: a lead looks at its code before anyone but its editors sees it.
      const bundle = reviewed[0]?.bundle;
      if (bundle && !(await bundleInfo(this.#db, bundle, this.#who.teamId))?.approved) {
        throw new UserError(
          'It cannot be published yet: a team lead must allow the page’s files first (Edit › Page › Allow it).',
          'invalid',
          'page.publish_unallowed',
        );
      }
      const waiting = reviewed[0] ? await new TeamComponents(this.#db, this.#who.teamId).publishProblems(reviewed[0].html) : [];
      if (waiting.length) {
        throw new UserError(`It cannot be published yet: ${waiting.join('; ')}. A lead reviews it in the team's settings, under Components.`, 'invalid', 'dashboard.components_pending', {
          p1: waiting.join('; '),
        });
      }
    }
    const rows = await this.#db.transaction(async (tx) => {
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
      const now = await this.#gate.find(name);
      if (now) this.#gate.assertActive(now);
      throw staleDraft(name, now?.draft_version ?? d.draft_version, version);
    }
    // The team's channels that hear of it: only what the whole team may read.
    if (visibility === 'team') {
      await channelEvent(this.#db, {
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
    if (!this.#gate.canShare(d)) {
      throw new UserError(`Only the owner of "${d.slug}" or a lead of the team can change who sees and edits it.`, 'forbidden', 'dashboard.share_forbidden', { p1: d.slug });
    }
  }

  /**
   * Who sees and edits a dashboard, for its owner and the team's leads: its
   * visibility, who may edit, the people granted access, and every member of
   * the team with what they can do with it and why.
   */
  async access(name: string) {
    const d = await this.#gate.visible(name);
    this.#mustShare(d);
    return {
      name: d.slug,
      visibility: d.visibility,
      edit_policy: d.edit_policy,
      area: areaOf(d),
      owner: d.owner_name,
      // A lead may manage someone else's private dashboard (its owner left): the panel names the owner.
      mine: this.#gate.isOwner(d),
      published: d.published_version !== null && d.archived_at === null,
      members: (await this.#members(d)).map(({ user_id: _, ...m }) => m),
    };
  }

  /**
   * The members of the team who see a dashboard's published version (none
   * while it is unpublished), for those who can see it themselves.
   */
  async audience(name: string): Promise<{ user_id: string; email: string; name: string }[]> {
    const d = await this.#gate.visible(name);
    if (d.published_version === null || d.archived_at !== null) return [];
    return (await this.#members(d)).filter((m) => m.sees).map((m) => ({ user_id: m.user_id, email: m.email, name: m.name }));
  }

  /**
   * The members of the team who open the dashboard, as get() decides for each: its published version, or its draft
   * as those who change it do (sees_draft: those who change it, or look after it). Worked out for all of them in one query.
   */
  async readers(name: string): Promise<{ user_id: string; email: string; name: string; sees_draft: boolean }[]> {
    const d = await this.#gate.visible(name);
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
    const d = await this.#gate.visible(name);
    return {
      id: d.id,
      name: d.slug,
      title: d.title,
      published: d.published_version !== null && d.archived_at === null,
      can_schedule: this.#gate.canEdit(d) && this.#who.role !== 'viewer',
      // Sees the published version: may have it sent to themselves.
      can_read: this.#gate.canView(d, 'published'),
      can_manage_all: this.#gate.canShare(d),
      visibility: d.visibility,
    };
  }

  /** Every member of the team, with what they can do with a dashboard. */
  async #members(d: DashboardRow) {
    const members = await this.#db.query<{ user_id: string; email: string; name: string; role: Role; in_area: boolean; grant: 'view' | 'edit' | null }>(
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
    const d = await this.#gate.visible(name);
    this.#gate.assertActive(d);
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
    await this.#db.transaction(async (tx) => {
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
      await notify(this.#db, { userIds: granted, teamId: this.#who.teamId, kind: 'dashboard.shared', by: this.#who.userId, subject: { href: `/d/${encodeURIComponent(d.slug)}`, who: this.#who.userName, title: d.title } });
    }
    return this.access(name);
  }
}
