import { randomBytes, randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { issueToken, removeMember, revokeToken, type TeamRef } from './admin.js';
import type { TokenScope } from './auth.js';
import { SERVICE_DOMAIN } from './service-email.js';
import type { ServiceAccount } from './shared/api/admin.js';

export { isServiceEmail, SERVICE_DOMAIN } from './service-email.js';
export type { ServiceAccount, ServiceToken } from './shared/api/admin.js';

/**
 * Service accounts (PLAT-5): a member of one team that is not a person (a nightly job, a spreadsheet, an agent), with
 * a role (editor or viewer), areas if the lead gives it some (their database users then read for it), and tokens of
 * its own. It never signs in (no password, no single sign-on, no invitation, no directory), the team's lists of people
 * leave it out, and nothing is mailed to it. Its tokens keep working when the lead who made it leaves; deleting it
 * ends them, as a person leaving the team. Its address is made up, under a domain that cannot exist.
 */

export const SERVICE_ROLES = ['editor', 'viewer'] as const;
export type ServiceRole = ServiceAccount['role'];
/** Service accounts a team keeps at most. */
export const MAX_SERVICE_ACCOUNTS = 50;
const NAME_MAX = 80;

const iso = (v: Date | string | null) => (v === null ? null : new Date(v).toISOString());

function nameOf(value: unknown): string {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > NAME_MAX) throw new UserError(`Name the service account in up to ${NAME_MAX} characters.`, 'invalid', 'service.name', { p1: NAME_MAX });
  return name;
}

function roleOf(value: unknown): ServiceRole {
  if ((SERVICE_ROLES as readonly unknown[]).includes(value)) return value as ServiceRole;
  throw new UserError('A service account is an editor or a viewer.', 'invalid', 'service.role');
}

/** The team's areas by their slugs, checked; undefined: unchanged. */
async function areasOf(db: Db, teamId: string, value: unknown): Promise<{ id: string; slug: string }[] | undefined> {
  if (value === undefined) return undefined;
  const slugs = Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : null;
  if (!slugs) throw new UserError('Give its areas as a list of their ids.', 'invalid', 'service.areas');
  if (!slugs.length) return [];
  const found = await db.query<{ id: string; slug: string }>('SELECT id, slug FROM areas WHERE team_id = $1 AND slug = ANY($2::text[])', [teamId, slugs]);
  const missing = slugs.filter((s) => !found.some((a) => a.slug === s));
  if (missing.length) throw new UserError(`There is no area ${missing.join(', ')} in this team.`, 'invalid', 'service.no_area', { p1: missing.join(', ') });
  return found;
}

/** The team's service accounts, each with its areas and its tokens that still work. */
export async function listServiceAccounts(db: Db, teamId: string): Promise<ServiceAccount[]> {
  const rows = await db.query<{ id: string; name: string; role: ServiceRole; created_at: Date | string; areas: string[] | null }>(
    `SELECT u.id, u.name, m.role, u.created_at,
            (SELECT array_agg(a.slug ORDER BY a.slug) FROM area_members am JOIN areas a ON a.id = am.area_id WHERE am.user_id = u.id AND a.team_id = $1) AS areas
       FROM users u JOIN team_members m ON m.user_id = u.id AND m.team_id = $1
      WHERE u.kind = 'service' ORDER BY lower(u.name), u.created_at`,
    [teamId],
  );
  if (!rows.length) return [];
  const tokens = await db.query<{
    user_id: string;
    prefix: string;
    name: string;
    scope: TokenScope;
    read_only: boolean;
    created_at: Date | string;
    last_used_at: Date | string | null;
    expires_at: Date | string | null;
  }>(
    `SELECT user_id, prefix, name, scope, read_only, created_at, last_used_at, expires_at FROM api_tokens
      WHERE team_id = $1 AND user_id = ANY($2::uuid[]) AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
      ORDER BY created_at DESC`,
    [teamId, rows.map((r) => r.id)],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    areas: r.areas ?? [],
    created_at: iso(r.created_at)!,
    tokens: tokens
      .filter((t) => t.user_id === r.id)
      .map((t) => ({ prefix: t.prefix, name: t.name, scope: t.scope, read_only: t.read_only, created_at: iso(t.created_at)!, last_used_at: iso(t.last_used_at), expires_at: iso(t.expires_at) })),
  }));
}

/** A service account of the team, by its id; else not found. */
async function own(db: Db, teamId: string, id: string): Promise<{ id: string; email: string; name: string }> {
  const [row] = /^[0-9a-f-]{36}$/i.test(id)
    ? await db.query<{ id: string; email: string; name: string }>(
        "SELECT u.id, u.email, u.name FROM users u JOIN team_members m ON m.user_id = u.id AND m.team_id = $1 WHERE u.id = $2 AND u.kind = 'service'",
        [teamId, id],
      )
    : [];
  if (!row) throw new UserError('There is no such service account in this team.', 'not_found', 'service.not_found');
  return row;
}

/** Makes a service account in the team: its name, its role and its areas. */
export async function createServiceAccount(db: Db, teamId: string, input: { name?: unknown; role?: unknown; areas?: unknown }): Promise<ServiceAccount> {
  const name = nameOf(input.name);
  const role = roleOf(input.role ?? 'viewer');
  const areas = (await areasOf(db, teamId, input.areas ?? [])) ?? [];
  const [count] = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM users u JOIN team_members m ON m.user_id = u.id AND m.team_id = $1 WHERE u.kind = 'service'",
    [teamId],
  );
  if ((count?.n ?? 0) >= MAX_SERVICE_ACCOUNTS) {
    throw new UserError(`A team keeps ${MAX_SERVICE_ACCOUNTS} service accounts: delete one first.`, 'invalid', 'service.too_many', { p1: MAX_SERVICE_ACCOUNTS });
  }
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.query("INSERT INTO users (id, email, name, kind) VALUES ($1, $2, $3, 'service')", [id, `svc-${randomBytes(6).toString('hex')}@${SERVICE_DOMAIN}`, name]);
    await tx.query('INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)', [teamId, id, role]);
    for (const a of areas) await tx.query('INSERT INTO area_members (area_id, user_id) VALUES ($1, $2)', [a.id, id]);
  });
  return (await listServiceAccounts(db, teamId)).find((s) => s.id === id)!;
}

/** Changes a service account's name, role or areas (what is not given stays). */
export async function updateServiceAccount(db: Db, teamId: string, id: string, input: { name?: unknown; role?: unknown; areas?: unknown }): Promise<ServiceAccount> {
  const sa = await own(db, teamId, id);
  const name = input.name === undefined ? undefined : nameOf(input.name);
  const role = input.role === undefined ? undefined : roleOf(input.role);
  const areas = await areasOf(db, teamId, input.areas);
  await db.transaction(async (tx) => {
    if (name !== undefined) await tx.query('UPDATE users SET name = $2 WHERE id = $1', [sa.id, name]);
    if (role !== undefined) await tx.query('UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2', [teamId, sa.id, role]);
    if (areas !== undefined) {
      await tx.query('DELETE FROM area_members WHERE user_id = $1 AND area_id IN (SELECT id FROM areas WHERE team_id = $2)', [sa.id, teamId]);
      for (const a of areas) await tx.query('INSERT INTO area_members (area_id, user_id) VALUES ($1, $2)', [a.id, sa.id]);
    }
  });
  return (await listServiceAccounts(db, teamId)).find((s) => s.id === id)!;
}

/** Deletes a service account: as a person leaving the team, its tokens end and what it set up stops. */
export async function deleteServiceAccount(db: Db, team: TeamRef, id: string): Promise<{ name: string }> {
  const sa = await own(db, team.id, id);
  await removeMember(db, { team: `${team.organizationSlug}/${team.slug}`, email: sa.email });
  return { name: sa.name };
}

/** A token for a service account: for the assistant's tools (MCP) or the read API, shown once. */
export async function issueServiceToken(
  db: Db,
  teamId: string,
  id: string,
  input: { name?: unknown; expires_days?: unknown; scope?: unknown; read_only?: unknown },
): Promise<{ token: string; prefix: string; expires_at: string | null; scope: TokenScope; read_only: boolean; account: string }> {
  const sa = await own(db, teamId, id);
  const scope: TokenScope = input.scope === 'api' ? 'api' : 'mcp';
  const days = input.expires_days === undefined ? undefined : typeof input.expires_days === 'number' ? input.expires_days : Number.NaN;
  const t = await issueToken(db, {
    userId: sa.id,
    teamId,
    name: typeof input.name === 'string' && input.name.trim() ? input.name : sa.name,
    expiresDays: days,
    scope,
    readOnly: scope === 'mcp' && input.read_only === true,
  });
  return { ...t, account: sa.name };
}

/** Revokes one of a service account's tokens. */
export async function revokeServiceToken(db: Db, teamId: string, id: string, prefix: string): Promise<{ name: string }> {
  const sa = await own(db, teamId, id);
  await revokeToken(db, prefix, { userId: sa.id, teamId });
  return { name: sa.name };
}
