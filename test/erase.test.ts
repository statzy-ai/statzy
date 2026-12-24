import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createToken, createUser, setMember, setPassword } from '../src/admin.js';
import { addOrganizationAdmin, createInvitation, setInstallationAdmin } from '../src/access.js';
import { audit } from '../src/audit.js';
import { run } from '../src/cli.js';
import { erasePerson, mentionsOf, planErasure, scrubber } from '../src/erase.js';
import { enqueue } from '../src/jobs.js';
import type { Runtime } from '../src/runtime.js';
import { openSession } from '../src/sessions.js';
import { buildWorld, PASSWORD, type World } from './helpers.js';

/** Erasing a person: nothing says who they were, what they made for their team stays, and nothing new escapes unseen. */

const EMAIL = 'zoraida.quintanilla@demo.com';
const NAME = 'Zoraida "Zori" Quintanilla';
const BEFORE = 'zoraida.old@demo.com';

/**
 * Every column that names a person, and what erasing one does with it. A new one fails the test below until it is
 * written here, and in src/erase.ts when its rows are only the person's.
 */
const KEPT_WITHOUT_NAME = [
  // What they made, changed, approved or asked for the team.
  'ai_usage.user_id', 'analysis_schedules.created_by', 'analysis_schedules.run_as', 'answer_ratings.user_id', 'app_actions.decided_by', 'app_calls.user_id',
  'app_tools.approved_by', 'apps.created_by', 'audit_log.actor_id', 'connection_access.created_by', 'conversations.expected_by', 'conversations.reference_by',
  'conversations.user_id', 'dashboard_access.granted_by', 'dashboard_assets.created_by', 'dashboard_comments.author_id', 'dashboard_comments.resolved_by',
  'dashboard_schedules.created_by', 'dashboard_schedules.run_as', 'dashboard_team_shares.shared_by', 'dashboard_versions.author_id', 'dashboard_views.user_id',
  'dashboards.archived_by', 'dashboards.owner_id', 'dashboards.template_by', 'dataset_extracts.created_by', 'dataset_extracts.run_as', 'dataset_versions.created_by',
  'datasets.certified_by', 'datasets.created_by', 'datasets.updated_by', 'db_agents.created_by', 'design_systems.updated_by', 'eval_monthly.user_id', 'eval_runs.started_by',
  'file_tables.imported_by', 'file_tables.source_by', 'guide_suggestions.decided_by', 'guide_suggestions.suggested_by', 'invitations.invited_by', 'metrics.certified_by',
  'metrics.created_by', 'metrics.updated_by', 'organization_ai.updated_by', 'organization_audit_sinks.created_by', 'organization_domains.created_by',
  'organization_domains.verified_by', 'organization_sso.updated_by', 'page_bundles.approved_by', 'page_bundles.created_by', 'query_log.user_id', 'scim_tokens.created_by',
  'share_links.created_by', 'team_channels.created_by', 'team_components.proposed_by', 'team_components.reviewed_by', 'team_events.created_by', 'team_google_accounts.set_by',
  'team_guide_files.updated_by', 'team_guides.updated_by',
];
const DELETED = [
  'analysis_schedule_recipients.user_id', 'api_tokens.user_id', 'app_accounts.user_id', 'app_sign_ins.user_id', 'area_members.user_id', 'assistant_notes.user_id',
  'dashboard_access.user_id', 'dashboard_marks.user_id', 'dashboard_presence.user_id', 'dashboard_schedule_recipients.user_id', 'notification_prefs.user_id',
  'notifications.user_id', 'oauth_grants.user_id', 'organization_admins.user_id', 'passkey_challenges.user_id', 'password_resets.user_id', 'push_subscriptions.user_id',
  'saved_questions.user_id', 'scim_group_members.user_id', 'scim_users.user_id', 'sessions.user_id', 'sign_in_tickets.user_id', 'team_members.user_id',
  'user_identities.user_id', 'user_passkeys.user_id', 'user_recovery_codes.user_id',
];

let world: World;
let id = '';
let team = '';
let org = '';
let ana = '';
const ids = { dashboard: randomUUID(), hidden: randomUUID(), mine: randomUUID(), shared: randomUUID(), delivery: randomUUID(), own: randomUUID() };

const rows = (sql: string, params: unknown[] = []) => world.db.query<Record<string, unknown>>(sql, params);

beforeAll(async () => {
  world = await buildWorld();
  const { db } = world;
  id = (await createUser(db, { email: EMAIL, name: NAME })).id;
  await setPassword(db, { email: EMAIL, password: PASSWORD });
  await setMember(db, { team: 'demo/spain', email: EMAIL, role: 'editor' });
  await addOrganizationAdmin(db, { organization: 'demo', email: EMAIL });
  await addOrganizationAdmin(db, { organization: 'demo', email: 'ana@demo.com' });
  await setInstallationAdmin(db, { email: 'ana@demo.com', admin: true });
  await setInstallationAdmin(db, { email: EMAIL, admin: true });
  [{ team, org }] = (await rows("SELECT t.id AS team, t.organization_id AS org FROM teams t WHERE t.slug = 'spain'")) as [{ team: string; org: string }];
  ana = String((await rows("SELECT id FROM users WHERE email = 'ana@demo.com'"))[0]!['id']);

  // How they sign in, and what the platform keeps for them.
  await openSession(db, id, { address: '203.0.113.7', userAgent: 'Mozilla' });
  await createToken(db, { team: 'demo/spain', email: EMAIL, name: 'Zoraida Quintanilla laptop' });
  for (const [table, columns, values] of [
    ['password_resets', 'id, user_id, token_hash, expires_at', `gen_random_uuid(), $1, 'x', now()`],
    ['sign_in_tickets', 'ticket_hash, user_id, purpose', `'t', $1, 'code'`],
    ['user_recovery_codes', 'user_id, code_hash', `$1, 'c'`],
    ['user_passkeys', 'id, user_id, credential_id, public_key, algorithm, name', `gen_random_uuid(), $1, '\\x01', '\\x02', -7, '${EMAIL}'`],
    ['passkey_challenges', 'user_id, purpose, challenge', `$1, 'register', 'c'`],
    ['user_identities', 'organization_id, subject, user_id', `'${org}', '${EMAIL}', $1`],
    ['push_subscriptions', 'id, user_id, endpoint, p256dh, auth', `gen_random_uuid(), $1, 'https://push.example/1', 'p', 'a'`],
    ['notification_prefs', 'user_id, kind, in_app', `$1, 'comment.reply', false`],
    ['notifications', 'id, user_id, team_id, kind, subject', `gen_random_uuid(), $1, '${team}', 'dashboard.shared', '{"who":"Ana"}'`],
    ['saved_questions', 'id, user_id, team_id, text, mode', `gen_random_uuid(), $1, '${team}', 'What did ${EMAIL} sell?', 'analysis'`],
    ['assistant_notes', 'user_id, team_id, text', `$1, '${team}', 'I am Zoraida'`],
  ] as const) {
    await rows(`INSERT INTO ${table} (${columns}) VALUES (${values})`, [id]);
  }

  // What they made: two dashboards, one only they see; a comment; a delivery of the team's, and one to themselves.
  for (const [d, visibility] of [[ids.dashboard, 'team'], [ids.hidden, 'private']] as const) {
    await rows('INSERT INTO dashboards (id, team_id, slug, title, owner_id, visibility, draft_version) VALUES ($1, $2, $3, $3, $4, $5, 1)', [d, team, `sales-${visibility}`, id, visibility]);
    await rows("INSERT INTO dashboard_versions (dashboard_id, version, doc, author_id, source) VALUES ($1, 1, '{}', $2, 'app')", [d, id]);
  }
  await rows('INSERT INTO dashboard_comments (id, dashboard_id, team_id, block, author_id, body) VALUES ($1, $2, $3, $4, $5, $6)', [randomUUID(), ids.dashboard, team, 'b1', id, 'These figures look low']);
  await rows('INSERT INTO dashboard_comments (id, dashboard_id, team_id, block, author_id, body) VALUES ($1, $2, $3, $4, $5, $6)', [randomUUID(), ids.dashboard, team, 'b1', ana, `Ask ${EMAIL} about it`]);
  await rows('INSERT INTO dashboard_marks (user_id, dashboard_id, favourite) VALUES ($1, $2, true)', [id, ids.dashboard]);
  for (const shared of [true, false]) {
    await rows('INSERT INTO dashboard_views (id, dashboard_id, user_id, name, query, shared) VALUES ($1, $2, $3, $4, $5, $6)', [randomUUID(), ids.dashboard, id, shared ? 'The team’s' : 'Mine', '?a=1', shared]);
  }
  for (const [s, personal] of [[ids.delivery, false], [ids.own, true]] as const) {
    await rows("INSERT INTO dashboard_schedules (id, dashboard_id, created_by, frequency, hour, next_run_at, personal, last_error, stopped_by) VALUES ($1, $2, $3, 'daily', 9, now(), $4, $5, $6)", [
      s, ids.dashboard, id, personal, `550 <${EMAIL}> mailbox full`, [EMAIL, 'other@demo.com'],
    ]);
  }
  await rows("INSERT INTO dashboard_schedule_guests (schedule_id, email, token, token_hash) VALUES ($1, $2, 'g1', 'h1'), ($1, 'guest@demo.com', 'g2', 'h2')", [ids.delivery, BEFORE]);

  // Two conversations, one of them shared with the team, each with what was said.
  for (const [c, shared] of [[ids.mine, false], [ids.shared, true]] as const) {
    await rows(`INSERT INTO conversations (id, team_id, user_id, title, model, mode, shared_at) VALUES ($1, $2, $3, 'Sales', 'm', 'analysis', ${shared ? 'now()' : 'NULL'})`, [c, team, id]);
    await rows("INSERT INTO conversation_messages (conversation_id, seq, turn, role, content) VALUES ($1, 1, 1, 'user', $2)", [c, JSON.stringify(shared ? 'How did we do?' : `I am ${EMAIL}`)]);
  }

  // What the platform wrote about them: in the log, in someone else's bell, in an email it could not send yet.
  await createInvitation(db, { email: BEFORE, invitedBy: ana, target: { kind: 'organization', organizationId: org } }).catch(() => undefined);
  await audit(db, { organizationId: org, actorId: id, action: 'auth.sign_in', target: BEFORE, details: { method: 'password', address: '203.0.113.7' } });
  await audit(db, { organizationId: org, actorId: ana, action: 'member.role', target: EMAIL.toUpperCase(), details: { role: 'editor', people: [`${NAME} <${EMAIL}>`, 'marzoraida.quintanilla@demo.com'] } });
  await audit(db, { organizationId: org, actorId: ana, action: 'schedule.hand_over', target: 'Sales', details: { runs_as: NAME } });
  await audit(db, { organizationId: org, actorId: id, action: 'assistant.notes', target: NAME });
  await rows('INSERT INTO notifications (id, user_id, team_id, kind, subject) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), ana, team, 'comment.mention', JSON.stringify({ who: NAME, title: 'Sales' })]);
  await enqueue(db, { kind: 'mail.retry', teamId: team, payload: { message: { to: EMAIL, subject: 's', text: 't' } } });
  await enqueue(db, { kind: 'mail.retry', teamId: team, payload: { message: { to: 'luis@demo.com', subject: `${NAME} mentioned you`, text: `From ${NAME} <${EMAIL}>` } } });
}, 60_000);
afterAll(async () => {
  vi.restoreAllMocks();
  await world?.db.close();
});

describe('erasing a person', () => {
  it('knows every column that names one', async () => {
    const found = await rows(
      `SELECT c.conrelid::regclass::text || '.' || a.attname AS key FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass ORDER BY 1`,
    );
    expect(found.map((r) => r['key'])).toEqual([...KEPT_WITHOUT_NAME, ...DELETED].sort());
  });

  it('is refused while something depends on them, and for what is not a person', async () => {
    const { db } = world;
    await expect(planErasure(db, 'nobody@demo.com')).rejects.toThrow('Nobody has the email nobody@demo.com.');
    // Ana is the only lead of a team with others in it.
    await expect(erasePerson(db, 'ana@demo.com')).rejects.toThrow('only lead of demo/spain');
    // A directory that still sends them would bring them back.
    await rows("INSERT INTO scim_users (organization_id, user_id, user_name, active) VALUES ($1, $2, $3, true)", [org, id, BEFORE]);
    await expect(erasePerson(db, EMAIL)).rejects.toThrow('The directory of demo still sends this person');
    await rows('UPDATE scim_users SET active = false WHERE user_id = $1', [id]);
    // The last admin of the installation, and of an organization.
    await setInstallationAdmin(db, { email: 'ana@demo.com', admin: false });
    await expect(erasePerson(db, EMAIL)).rejects.toThrow('The installation needs at least one admin');
    await setInstallationAdmin(db, { email: 'ana@demo.com', admin: true });
    await rows('DELETE FROM organization_admins WHERE user_id = $1', [ana]);
    await expect(erasePerson(db, EMAIL)).rejects.toThrow('only admin of demo');
    await addOrganizationAdmin(db, { organization: 'demo', email: 'ana@demo.com' });
    // Their own name is no placeholder.
    await expect(erasePerson(db, EMAIL, { name: NAME })).rejects.toThrow('cannot have it');
    // None of it touched them.
    expect(await rows('SELECT name FROM users WHERE id = $1', [id])).toEqual([{ name: NAME }]);
    expect(await rows('SELECT role FROM team_members WHERE user_id = $1', [id])).toEqual([{ role: 'editor' }]);
  });

  it('says what it would do first, and changes nothing until it is told to', async () => {
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((l: string) => void out.push(l));
    const rt = { db: world.db } as unknown as Runtime;
    await run(rt, 'user', 'erase', { email: EMAIL });
    expect(out.join('\n')).toContain(`Erasing ${NAME} <${EMAIL}> (before: ${BEFORE})`);
    expect(out.join('\n')).toMatch(/Leaves\s+demo\/spain/);
    expect(out.join('\n')).toMatch(/Deletes\s+1 conversation they shared with nobody, 1 delivery to themselves, 1 token, 1 session/);
    expect(out.join('\n')).toMatch(/Keeps\s+2 dashboards \(1 private: a team lead opens them from now on\), 1 shared conversation and 1 comment/);
    expect(out.at(-1)).toContain('Nothing was changed');
    expect(await rows('SELECT kind FROM users WHERE id = $1', [id])).toEqual([{ kind: 'person' }]);

    out.length = 0;
    await run(rt, 'user', 'erase', { email: EMAIL, name: 'Someone who left', force: true } as never);
    // What Ana wrote about them is hers to change: it is said where it is.
    expect(out.filter((l) => l.startsWith('  '))).toEqual(['  dashboard_comments.body: 1 row']);
    vi.restoreAllMocks();
  });

  it('leaves nothing that says who they were, but what people wrote', async () => {
    expect(await mentionsOf(world.db, { name: NAME, email: EMAIL, formerEmails: [BEFORE] })).toEqual([{ where: 'dashboard_comments.body', rows: 1 }]);
    // Every text of the database, for any part of their name or addresses: besides that comment, only the log's
    // marzoraida.quintanilla@demo.com, who is someone else.
    const columns = await rows("SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = current_schema() AND data_type IN ('text', 'json', 'jsonb', 'ARRAY')");
    expect(columns.length).toBeGreaterThan(200);
    const left: string[] = [];
    for (const { t, c } of columns) {
      const [n] = await rows(`SELECT count(*)::int AS n FROM "${t}" WHERE "${c}"::text ~* 'quintanilla|zoraida|zori|203\\.0\\.113\\.7'`);
      if (n!['n']) left.push(`${t}.${c}: ${n!['n']}`);
    }
    expect(left.sort()).toEqual(['audit_log.details: 1', 'dashboard_comments.body: 1']);
    const [who] = await rows('SELECT * FROM users WHERE id = $1', [id]);
    expect(who).toMatchObject({
      kind: 'erased', name: 'Someone who left', email: `${id}@erased.statzy.invalid`, is_admin: false,
      password_hash: null, totp_secret: null, language: null, last_team_id: null, signed_in_at: null,
    });
    for (const column of DELETED) {
      const [table, name] = column.split('.') as [string, string];
      expect(await rows(`SELECT 1 FROM ${table} WHERE ${name} = $1`, [id]), column).toEqual([]);
    }
    expect(await rows('SELECT 1 FROM invitations WHERE email = $1', [BEFORE])).toEqual([]);
  });

  it('keeps what they made for the team, under the made-up name', async () => {
    expect(await rows('SELECT d.id, u.name FROM dashboards d JOIN users u ON u.id = d.owner_id WHERE d.id = ANY($1::uuid[]) ORDER BY d.slug', [[ids.dashboard, ids.hidden]])).toEqual([
      { id: ids.hidden, name: 'Someone who left' },
      { id: ids.dashboard, name: 'Someone who left' },
    ]);
    expect(await rows('SELECT body FROM dashboard_comments WHERE author_id = $1', [id])).toEqual([{ body: 'These figures look low' }]);
    expect(await rows('SELECT id FROM conversations WHERE user_id = $1', [id])).toEqual([{ id: ids.shared }]);
    expect(await rows('SELECT name FROM dashboard_views WHERE user_id = $1', [id])).toEqual([{ name: 'The team’s' }]);
    // The team's delivery waits, stopped, for a lead to hand it over; the one to themselves is gone.
    expect(await rows('SELECT id, paused, stopped_by FROM dashboard_schedules WHERE created_by = $1', [id])).toEqual([{ id: ids.delivery, paused: true, stopped_by: ['other@demo.com'] }]);
    expect(await rows('SELECT email FROM dashboard_schedule_guests WHERE schedule_id = $1', [ids.delivery])).toEqual([{ email: 'guest@demo.com' }]);
  });

  it('keeps the activity log and other people’s notices, saying the made-up name', async () => {
    const at = `${id}@erased.statzy.invalid`;
    const log = await rows("SELECT action, target, details FROM audit_log WHERE action IN ('auth.sign_in', 'member.role', 'schedule.hand_over', 'assistant.notes', 'person.erase') AND (actor_id IS NOT NULL OR action = 'person.erase') ORDER BY id");
    expect(log).toEqual([
      { action: 'auth.sign_in', target: at, details: { method: 'password' } },
      { action: 'member.role', target: at, details: { role: 'editor', people: [`Someone who left <${at}>`, 'marzoraida.quintanilla@demo.com'] } },
      { action: 'schedule.hand_over', target: 'Sales', details: { runs_as: 'Someone who left' } },
      { action: 'assistant.notes', target: 'Someone who left', details: {} },
      { action: 'person.erase', target: at, details: { via: 'cli' } },
    ]);
    expect(await rows("SELECT subject FROM notifications WHERE user_id = $1 AND kind = 'comment.mention'", [ana])).toEqual([{ subject: { who: 'Someone who left', title: 'Sales' } }]);
    // An email to them is never sent; one to somebody else goes without their name.
    const waiting = await rows("SELECT payload FROM jobs WHERE kind = 'mail.retry'");
    expect(waiting).toEqual([{ payload: { message: { to: 'luis@demo.com', subject: 'Someone who left mentioned you', text: `From Someone who left <${at}>` } } }]);
  });

  it('lets nobody in as them, nor take their made-up address; and their own is free again', async () => {
    const { db } = world;
    const at = `${id}@erased.statzy.invalid`;
    await expect(openSession(db, id)).rejects.toThrow('Nobody signs in with that account');
    await expect(setPassword(db, { email: at, password: PASSWORD })).rejects.toThrow();
    await expect(createUser(db, { email: `new@erased.statzy.invalid`, name: 'New' })).rejects.toThrow('Invalid email');
    await expect(createInvitation(db, { email: at, invitedBy: ana, target: { kind: 'organization', organizationId: org } })).rejects.toThrow('Invalid email');
    await expect(planErasure(db, at)).rejects.toThrow('Nobody has the email');
    // Someone who comes back is someone new, with nothing of before.
    const again = await createUser(db, { email: EMAIL, name: NAME });
    expect(again.id).not.toBe(id);
  });
});

describe('replacing a name and an address', () => {
  const to = { name: 'X', email: 'x@y.invalid' };
  it('takes the whole address only, whatever its case', () => {
    const s = scrubber({ name: 'Ana', namesake: false }, ['ana@x.com'], to);
    expect(s.text('ana@x.com')).toBe('x@y.invalid');
    expect(s.text('To Ana <ANA@x.com>.')).toBe('To X <x@y.invalid>.');
    expect(s.text('mariana@x.com, ana@x.com.mx, ana@x.common, j.ana@x.com')).toBe('mariana@x.com, ana@x.com.mx, ana@x.common, j.ana@x.com');
    // A name inside a longer text is a word, unless the address is there too.
    expect(s.text('Ana sales')).toBe('Ana sales');
    expect(s.text('Mariana and Ana (ana@x.com)')).toBe('Mariana and X (x@y.invalid)');
    expect(s.json({ 'ana@x.com': ['Ana', 1, null, { who: 'Ana' }] })).toEqual({ 'x@y.invalid': ['X', 1, null, { who: 'X' }] });
  });

  it('leaves a name alone when someone else has it', () => {
    const s = scrubber({ name: 'Ana', namesake: true }, ['ana@x.com'], to);
    expect(s.text('Ana')).toBe('Ana');
    expect(s.text('Ana <ana@x.com>')).toBe('X <x@y.invalid>');
    const full = (namesake: boolean) => scrubber({ name: 'Ana Ruiz', namesake }, ['ana@x.com'], to).text('Ana Ruiz mentioned you');
    expect([full(false), full(true)]).toEqual(['X mentioned you', 'Ana Ruiz mentioned you']);
  });
});
