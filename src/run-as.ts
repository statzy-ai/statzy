import type { Db } from './db.js';
import { UserError } from './errors.js';

/**
 * Whose access scheduled work reads with (PLAT-5): its author, unless a lead handed it over to themselves or to one of
 * the team's service accounts. Row access is the database's (an area's database user, the member's role), so a
 * hand-over is always a lead's explicit choice, in the activity log, never automatic. The work stops when the member
 * it runs as leaves the team, not when its author does.
 */

export type RunAsKind = 'delivery' | 'investigation' | 'extract';
const TABLE: Record<RunAsKind, string> = { delivery: 'dashboard_schedules', investigation: 'analysis_schedules', extract: 'dataset_extracts' };

/** Who it runs as now, for the list: a person or a service account, by name. */
export interface RunsAs {
  id: string;
  name: string;
  service: boolean;
}

const UUID = /^[0-9a-f-]{36}$/i;

async function rowOf(db: Db, teamId: string, kind: RunAsKind, id: string) {
  const sql =
    kind === 'delivery'
      ? 'SELECT s.created_by, s.personal, d.title AS what FROM dashboard_schedules s JOIN dashboards d ON d.id = s.dashboard_id WHERE s.id = $1 AND d.team_id = $2'
      : kind === 'investigation'
        ? 'SELECT created_by, false AS personal, left(question, 120) AS what FROM analysis_schedules WHERE id = $1 AND team_id = $2'
        : 'SELECT created_by, false AS personal, table_name AS what FROM dataset_extracts WHERE id = $1 AND team_id = $2';
  const [row] = UUID.test(id) ? await db.query<{ created_by: string | null; personal: boolean; what: string }>(sql, [id, teamId]) : [];
  if (!row) throw new UserError('There is no such scheduled work in this team.', 'not_found', 'scheduled.not_found');
  return row;
}

/**
 * Hands a team's delivery or alert, scheduled question or extract over: to its author again ('author'), to the lead
 * who does it ('me'), or to one of the team's service accounts (its id). A delivery someone set for themselves stays
 * theirs; a team's delivery needs an editor, since a viewer cannot send one.
 */
export async function setRunAs(db: Db, teamId: string, kind: RunAsKind, id: string, leadId: string, target: unknown): Promise<{ id: string; what: string; runs_as: RunsAs | null }> {
  const row = await rowOf(db, teamId, kind, id);
  if (row.personal) throw new UserError('A delivery someone set for themselves stays theirs: it is not handed over.', 'invalid', 'run_as.personal');
  let runAs: string | null;
  if (target === 'author') {
    const here = row.created_by
      ? await db.query('SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2', [teamId, row.created_by])
      : [];
    if (!here.length) throw new UserError('Its author is no longer in the team: hand it to yourself or to a service account.', 'invalid', 'run_as.author_gone');
    runAs = null;
  } else if (target === 'me') {
    runAs = leadId;
  } else {
    const [sa] =
      typeof target === 'string' && UUID.test(target)
        ? await db.query<{ id: string; role: string }>(
            "SELECT u.id, m.role FROM users u JOIN team_members m ON m.user_id = u.id AND m.team_id = $1 WHERE u.id = $2 AND u.kind = 'service'",
            [teamId, target],
          )
        : [];
    if (!sa) throw new UserError('Hand it to yourself or to one of the team’s service accounts.', 'invalid', 'run_as.not_member');
    if (kind === 'delivery' && sa.role === 'viewer') throw new UserError('A viewer cannot send a team’s delivery: make the service account an editor first.', 'invalid', 'run_as.viewer');
    runAs = sa.id;
  }
  // Back to whoever wrote it: as if never handed over.
  if (runAs === row.created_by) runAs = null;
  await db.query(`UPDATE ${TABLE[kind]} SET run_as = $2 WHERE id = $1`, [id, runAs]);
  const [named] = runAs ? await db.query<{ name: string; kind: string }>('SELECT name, kind FROM users WHERE id = $1', [runAs]) : [];
  return { id, what: row.what, runs_as: runAs && named ? { id: runAs, name: named.name, service: named.kind === 'service' } : null };
}
