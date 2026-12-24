import { removeMember } from './admin.js';
import { audit, organizationsOfPerson } from './audit.js';
import { count, type Db } from './db.js';
import { UserError } from './errors.js';
import { ERASED_DOMAIN } from './service-email.js';

/**
 * Erasing a person who asks to be forgotten. Their row stays, because what
 * they made for their team points to it (dashboards, datasets, comments, the
 * activity log), but nothing in it says who they were: a made-up name and
 * address take the place of theirs, there and wherever the platform copied
 * them. What was only theirs is deleted: the ways they signed in, their
 * tokens, notifications, notes and the conversations they shared with nobody.
 *
 * What people wrote is not rewritten (a comment, a guide, a page, a dataset):
 * mentionsOf says where their address or name is still written, for someone
 * to look at. Backups, emails already sent, the teams' channels and the
 * activity log's receiver are out of reach: docs/install.md says so.
 */

export const ERASED_NAME = 'Erased person';

export interface ErasurePlan {
  id: string;
  name: string;
  email: string;
  /** Other addresses they had here: the log of their sign-ins and their directory keep them. */
  formerEmails: string[];
  teams: string[];
  /** Kept, without their name. */
  keeps: { dashboards: number; privateDashboards: number; sharedConversations: number; comments: number };
  /** Deleted. */
  deletes: { conversations: number; personalDeliveries: number; tokens: number; sessions: number };
  /** Whether someone else here has the same name: records that say only the name are then left as they are. */
  namesake: boolean;
}

/** What erasing a person would do. Refused while something still depends on them, saying what to do first. */
export async function planErasure(db: Db, address: string): Promise<ErasurePlan> {
  const email = address.trim().toLowerCase();
  const [who] = await db.query<{ id: string; name: string; email: string; kind: string }>('SELECT id, name, email, kind FROM users WHERE email = $1', [email]);
  if (who?.kind === 'service') throw new UserError('That is a service account: a team lead deletes it in the team’s service accounts.');
  if (!who || who.kind !== 'person') throw new UserError(`Nobody has the email ${address}.`, 'not_found', 'person.not_found', { p1: address });

  const refs = async (sql: string) => (await db.query<{ ref: string }>(sql, [who.id])).map((r) => r.ref);
  // Their directory would create them again, with their name and address, the next time it sends its people.
  const directories = await refs(
    'SELECT o.slug AS ref FROM scim_users s JOIN organizations o ON o.id = s.organization_id WHERE s.user_id = $1 AND s.active AND s.deleted_at IS NULL ORDER BY 1',
  );
  if (directories.length) throw new UserError(`The directory of ${directories.join(', ')} still sends this person, and would create them again. Take them out of it first.`);
  await notTheLastAdmin(db, who.id);
  // The only person of a team leaves it with nobody: there is no one to make lead.
  const leading = await refs(
    `SELECT o.slug || '/' || t.slug AS ref FROM team_members m JOIN teams t ON t.id = m.team_id JOIN organizations o ON o.id = t.organization_id
      WHERE m.user_id = $1 AND m.role = 'lead'
        AND NOT EXISTS (SELECT 1 FROM team_members l WHERE l.team_id = m.team_id AND l.role = 'lead' AND l.user_id <> m.user_id)
        AND EXISTS (SELECT 1 FROM team_members p JOIN users u ON u.id = p.user_id WHERE p.team_id = m.team_id AND p.user_id <> m.user_id AND u.kind = 'person')
      ORDER BY 1`,
  );
  if (leading.length) throw new UserError(`This person is the only lead of ${leading.join(', ')}. Make someone else lead first.`);

  const n = (sql: string) => count(db, sql, [who.id]);
  return {
    id: who.id,
    name: who.name,
    email: who.email,
    formerEmails: (
      await db.query<{ email: string }>(
        `SELECT DISTINCT x.email FROM (
           SELECT lower(target) AS email FROM audit_log WHERE actor_id = $1 AND action LIKE 'auth.%'
           UNION ALL SELECT lower(user_name) FROM scim_users WHERE user_id = $1) x
          WHERE x.email LIKE '%_@_%' AND x.email <> $2 AND NOT EXISTS (SELECT 1 FROM users u WHERE u.email = x.email) ORDER BY 1`,
        [who.id, who.email],
      )
    ).map((r) => r.email),
    teams: await refs(
      `SELECT o.slug || '/' || t.slug AS ref FROM team_members m JOIN teams t ON t.id = m.team_id JOIN organizations o ON o.id = t.organization_id WHERE m.user_id = $1 ORDER BY 1`,
    ),
    keeps: {
      dashboards: await n('SELECT count(*) FROM dashboards WHERE owner_id = $1'),
      privateDashboards: await n("SELECT count(*) FROM dashboards WHERE owner_id = $1 AND visibility = 'private'"),
      sharedConversations: await n('SELECT count(*) FROM conversations WHERE user_id = $1 AND shared_at IS NOT NULL'),
      comments: await n('SELECT count(*) FROM dashboard_comments WHERE author_id = $1 AND deleted_at IS NULL'),
    },
    deletes: {
      conversations: await n('SELECT count(*) FROM conversations WHERE user_id = $1 AND shared_at IS NULL'),
      personalDeliveries: await n('SELECT count(*) FROM dashboard_schedules WHERE created_by = $1 AND personal'),
      tokens: await n('SELECT count(*) FROM api_tokens WHERE user_id = $1'),
      sessions: await n('SELECT count(*) FROM sessions WHERE user_id = $1'),
    },
    namesake: (await count(db, "SELECT count(*) FROM users WHERE lower(name) = lower($1) AND id <> $2 AND kind <> 'erased'", [who.name, who.id])) > 0,
  };
}

/** The installation and each organization keep an admin. The rows are locked, so in a transaction nobody else steps down meanwhile. */
async function notTheLastAdmin(db: Db, userId: string): Promise<void> {
  const admins = await db.query<{ id: string }>('SELECT id FROM users WHERE is_admin FOR UPDATE');
  if (admins.length === 1 && admins[0]!.id === userId) throw new UserError('The installation needs at least one admin. Make someone else admin first.', 'invalid', 'admin.last');
  await db.query('SELECT id FROM organizations WHERE id IN (SELECT organization_id FROM organization_admins WHERE user_id = $1) ORDER BY id FOR UPDATE', [userId]);
  const alone = await db.query<{ slug: string }>(
    `SELECT o.slug FROM organization_admins a JOIN organizations o ON o.id = a.organization_id
      WHERE a.user_id = $1 AND NOT EXISTS (SELECT 1 FROM organization_admins b WHERE b.organization_id = a.organization_id AND b.user_id <> a.user_id) ORDER BY 1`,
    [userId],
  );
  if (alone.length) throw new UserError(`This person is the only admin of ${alone.map((o) => o.slug).join(', ')}. Add another one first.`);
}

/** Rows that are only the person's: how they sign in, what they were told, and what they kept for themselves. */
const THEIRS = [
  'DELETE FROM sessions WHERE user_id = $1',
  // Before the permissions they were given by (oauth_grants), which their access tokens name.
  'DELETE FROM api_tokens WHERE user_id = $1',
  'DELETE FROM oauth_grants WHERE user_id = $1',
  'DELETE FROM password_resets WHERE user_id = $1',
  'DELETE FROM sign_in_tickets WHERE user_id = $1',
  'DELETE FROM user_recovery_codes WHERE user_id = $1',
  'DELETE FROM user_passkeys WHERE user_id = $1',
  'DELETE FROM passkey_challenges WHERE user_id = $1',
  'DELETE FROM user_identities WHERE user_id = $1',
  'DELETE FROM scim_group_members WHERE user_id = $1',
  'DELETE FROM scim_users WHERE user_id = $1',
  'DELETE FROM organization_admins WHERE user_id = $1',
  'DELETE FROM dashboard_access WHERE user_id = $1',
  'DELETE FROM app_accounts WHERE user_id = $1',
  'DELETE FROM app_sign_ins WHERE user_id = $1',
  'DELETE FROM push_subscriptions WHERE user_id = $1',
  'DELETE FROM notification_prefs WHERE user_id = $1',
  'DELETE FROM notifications WHERE user_id = $1',
  'DELETE FROM dashboard_presence WHERE user_id = $1',
  'DELETE FROM dashboard_marks WHERE user_id = $1',
  // A view of a dashboard saved for the team is the team's.
  'DELETE FROM dashboard_views WHERE user_id = $1 AND NOT shared',
  'DELETE FROM saved_questions WHERE user_id = $1',
  'DELETE FROM assistant_notes WHERE user_id = $1',
  'DELETE FROM dashboard_schedule_recipients WHERE user_id = $1',
  'DELETE FROM analysis_schedule_recipients WHERE user_id = $1',
  'DELETE FROM dashboard_schedules WHERE created_by = $1 AND personal',
  // Their messages, evidence and files go with them. The ones shared with the team are the team's.
  'DELETE FROM conversations WHERE user_id = $1 AND shared_at IS NULL',
];

/** Where the platform itself writes people's addresses and names: copies, that a change of the person's row does not reach. */
const COPIES: { table: string; text: string[]; json: string[] }[] = [
  { table: 'audit_log', text: ['target'], json: ['details'] },
  { table: 'notifications', text: [], json: ['subject'] },
  { table: 'jobs', text: ['error'], json: ['payload', 'outcome'] },
  // What a mail server said of an address it refused.
  { table: 'dashboard_schedules', text: ['last_error'], json: [] },
  { table: 'analysis_schedules', text: ['last_error'], json: [] },
];

export interface Erased {
  /** The made-up address they are kept under. */
  email: string;
  name: string;
  /** Records of the platform where their address or name was replaced. */
  rewritten: number;
  /** Where people wrote their address or name, by table and column, and in how many rows. */
  mentions: { where: string; rows: number }[];
}

/**
 * Erases a person. They leave their teams first, as anyone who leaves one
 * (what they scheduled stops, and its leads are told); the rest is one
 * transaction, so a failure leaves them out of their teams and whole: running
 * it again finishes.
 */
export async function erasePerson(db: Db, address: string, options: { name?: string | undefined; via?: string } = {}): Promise<Erased> {
  const plan = await planErasure(db, address);
  const name = options.name?.trim() || ERASED_NAME;
  const email = `${plan.id}@${ERASED_DOMAIN}`;
  const emails = [plan.email, ...plan.formerEmails];
  if ([plan.name, ...emails].some((own) => name.toLowerCase().includes(own.toLowerCase()))) throw new UserError('What is left in the place of their name cannot have it.');
  const scrub = scrubber(plan, emails, { name, email });
  const organizations = await organizationsOfPerson(db, { userId: plan.id });
  for (const team of plan.teams) await removeMember(db, { team, email: plan.email, force: true });

  const rewritten = await db.transaction(async (tx) => {
    await notTheLastAdmin(tx, plan.id);
    for (const sql of THEIRS) await tx.query(sql, [plan.id]);
    // Written to by their address alone: as a guest of a delivery, in an invitation, in an email waiting to be sent again.
    await tx.query('DELETE FROM dashboard_schedule_guests WHERE lower(email) = ANY($1::text[])', [emails]);
    await tx.query('DELETE FROM invitations WHERE lower(email) = ANY($1::text[])', [emails]);
    await tx.query("DELETE FROM jobs WHERE kind = 'mail.retry' AND lower(payload->'message'->>'to') = ANY($1::text[])", [emails]);
    for (const e of emails) await tx.query('UPDATE dashboard_schedules SET stopped_by = array_remove(stopped_by, $1) WHERE $1 = ANY(stopped_by)', [e]);
    // From where they signed in: an address of a network can say who it is as well.
    await tx.query("UPDATE audit_log SET details = details - 'address' WHERE actor_id = $1 AND details->>'address' IS NOT NULL AND (action LIKE 'auth.%' OR action = 'password.reset')", [plan.id]);
    // Their own entries name them whoever else has their name.
    await tx.query("UPDATE audit_log SET target = $3 WHERE actor_id = $1 AND target = $2 AND action = 'assistant.notes'", [plan.id, plan.name, name]);
    let rows = 0;
    for (const copy of COPIES) rows += await rewrite(tx, copy, scrub);
    const gone = await tx.query(
      `UPDATE users SET kind = 'erased', name = $2, email = $3, is_admin = false, password_hash = NULL, totp_secret = NULL, totp_enabled_at = NULL,
              totp_last_step = NULL, language = NULL, last_team_id = NULL, signed_in_at = NULL
        WHERE id = $1 AND kind = 'person' RETURNING id`,
      [plan.id, name, email],
    );
    if (!gone.length) throw new UserError(`Nobody has the email ${address}.`, 'not_found', 'person.not_found', { p1: address });
    return rows;
  });

  for (const organizationId of organizations) await audit(db, { organizationId, action: 'person.erase', target: email, details: options.via ? { via: options.via } : {} });
  return { email, name, rewritten, mentions: await mentionsOf(db, plan) };
}

interface Scrub {
  /** Lower case: a row that has none of them has nothing to replace. */
  needles: string[];
  text(value: string): string;
  json(value: unknown): unknown;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Puts the made-up name and address in the place of a person's in what the platform wrote. */
export function scrubber(person: { name: string; namesake: boolean }, emails: string[], to: { name: string; email: string }): Scrub {
  // The whole address: ana@x.com is neither mariana@x.com nor ana@x.com.mx.
  const addresses = emails.map((e) => new RegExp(`(?<![\\p{L}\\p{N}._+%-])${escaped(e)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, 'giu'));
  const named = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(person.name)}(?![\\p{L}\\p{N}])`, 'gu');
  // A name someone else has may be about them, and one of a single word may be a word: those only go where they are
  // all that a value says, or beside the address.
  const anywhere = !person.namesake && /\s/.test(person.name.trim());
  const text = (value: string): string => {
    if (!person.namesake && value === person.name) return to.name;
    let out = value;
    for (const a of addresses) out = out.replace(a, () => to.email);
    return anywhere || out !== value ? out.replace(named, () => to.name) : value;
  };
  const json = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(json);
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [text(k), json(v)]));
    return value;
  };
  return { needles: [...emails, ...(person.namesake ? [] : [person.name])].map((n) => n.toLowerCase()), text, json };
}

const BATCH = 500;

/** Rewrites the rows of a table that have the person's address or name. Returns how many changed. */
async function rewrite(tx: Db, copy: (typeof COPIES)[number], scrub: Scrub): Promise<number> {
  const columns = [...copy.text, ...copy.json];
  const cast = (c: string) => (copy.json.includes(c) ? '::jsonb' : '');
  const found = columns.map((c) => `EXISTS (SELECT 1 FROM unnest($1::text[]) n WHERE strpos(lower(${c}::text), n) > 0)`).join(' OR ');
  // JSON writes a quote or a backslash with another before it.
  const needles = [...new Set(scrub.needles.flatMap((n) => [n, JSON.stringify(n).slice(1, -1)]))];
  let changed = 0;
  let after: string | null = null;
  for (;;) {
    const rows: Record<string, unknown>[] = await tx.query<Record<string, unknown>>(
      `SELECT id::text AS id, ${columns.join(', ')} FROM ${copy.table} WHERE (${found}) ${after === null ? '' : `AND id > $2::${copy.table === 'audit_log' ? 'bigint' : 'uuid'}`} ORDER BY ${copy.table}.id LIMIT ${BATCH}`,
      after === null ? [needles] : [needles, after],
    );
    for (const row of rows) {
      const values = columns.map((c) => {
        const v = row[c];
        if (v === null || v === undefined) return null;
        return copy.json.includes(c) ? JSON.stringify(scrub.json(v)) : scrub.text(String(v));
      });
      if (columns.every((c, i) => (copy.json.includes(c) ? JSON.stringify(row[c] ?? null) === (values[i] ?? 'null') : (row[c] ?? null) === values[i]))) continue;
      await tx.query(`UPDATE ${copy.table} SET ${columns.map((c, i) => `${c} = $${i + 2}${cast(c)}`).join(', ')} WHERE id::text = $1`, [row['id'], ...values]);
      changed++;
    }
    if (rows.length < BATCH) return changed;
    after = String(rows.at(-1)!['id']);
  }
}

/**
 * Where a person's address or name is written in the platform's database, by
 * table and column. A name of one word is not looked for: it is a word.
 */
export async function mentionsOf(db: Db, person: { name: string; email: string; formerEmails: string[] }): Promise<{ where: string; rows: number }[]> {
  const inJson = (w: string) => [...new Set([w, JSON.stringify(w).slice(1, -1)])];
  // The same limits as when one is replaced: the whole address, and the name as words of its own.
  const emails = [person.email, ...person.formerEmails].map((e) => ({ word: e, like: `(?<![[:alnum:]._+%-])${escaped(e)}(?![[:alnum:]_-]|\\.[[:alnum:]])` }));
  const names = /\s/.test(person.name.trim()) ? inJson(person.name.trim()).map((n) => ({ word: n, like: `(?<![[:alnum:]])${escaped(n)}(?![[:alnum:]])` })) : [];
  const looked = [...emails, ...names];
  const columns = await db.query<{ t: string; c: string }>(
    `SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = current_schema() AND (c.data_type IN ('text', 'json', 'jsonb') OR c.udt_name = '_text') ORDER BY 1, c.ordinal_position`,
  );
  const tables = new Map<string, string[]>();
  for (const { t, c } of columns) tables.set(t, [...(tables.get(t) ?? []), c]);
  const out: { where: string; rows: number }[] = [];
  for (const [table, texts] of tables) {
    const [row] = await db.query<Record<string, number>>(
      // Looking for the plain text first: a pattern is slow over long conversations.
      `SELECT ${texts.map((c, i) => `count(*) FILTER (WHERE EXISTS (SELECT 1 FROM unnest($1::text[], $2::text[]) n(word, pattern) WHERE strpos(lower("${c}"::text), n.word) > 0 AND "${c}"::text ~* n.pattern))::int AS c${i}`).join(', ')} FROM "${table}"`,
      [looked.map((l) => l.word.toLowerCase()), looked.map((l) => l.like)],
    );
    texts.forEach((c, i) => {
      const rows = Number(row?.[`c${i}`] ?? 0);
      if (rows) out.push({ where: `${table}.${c}`, rows });
    });
  }
  return out;
}
