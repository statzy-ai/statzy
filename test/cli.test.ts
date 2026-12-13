import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OPTIONS, parseCommandLine, run } from '../src/cli.js';
import type { Runtime } from '../src/runtime.js';
import { buildWorld, type World } from './helpers.js';

/** The command line: each command takes its own options, and what it changes is in the activity log, by the command line. */

let world: World;
let rt: Runtime;
const out: string[] = [];
beforeAll(async () => {
  world = await buildWorld();
  const s = world.services;
  rt = { db: s.db, box: s.pool.box, pool: s.pool, plugins: s.plugins, serverPlugins: s.serverPlugins, config: { publicUrl: 'https://bi.example.com', pluginsDir: 'plugins' } } as unknown as Runtime;
  vi.spyOn(console, 'log').mockImplementation((l: string) => void out.push(l));
});
afterAll(async () => {
  vi.restoreAllMocks();
  await world?.db.close();
});

const entries = async (action: string) =>
  world.db.query<{ org: string; team: string | null; actor_id: string | null; target: string; details: Record<string, unknown> }>(
    `SELECT o.slug AS org, t.slug AS team, a.actor_id, a.target, a.details FROM audit_log a JOIN organizations o ON o.id = a.organization_id
       LEFT JOIN teams t ON t.id = a.team_id WHERE a.action = $1 ORDER BY o.slug`,
    [action],
  );

describe('the command line', () => {
  it("refuses an option its command does not take, instead of ignoring it", () => {
    expect(() => parseCommandLine(['token', 'create', '--team', 'demo/spain', '--email', 'ana@demo.com', '--role', 'lead'])).toThrow(
      '--role does not go with token create. It takes --team, --email, --name, --read-only.',
    );
    expect(() => parseCommandLine(['show', '--force'])).toThrow('--force does not go with show. It takes no options.');
    expect(parseCommandLine(['backup', 'verify', 'copies/monday'])).toEqual({ command: 'backup', action: 'verify', target: 'copies/monday', flags: {} });
    expect(parseCommandLine(['restore', '--from', 'copies/monday', '--force']).flags).toEqual({ from: 'copies/monday', force: true });
    // An option no command takes is refused by the parser itself.
    expect(() => parseCommandLine(['show', '--everything'])).toThrow(/Unknown option/);
    // Every command run() knows says its options.
    for (const key of ['member set', 'token revoke', 'connection limits', 'plugin enable', 'secret-key reseal']) expect(OPTIONS[key]).toBeDefined();
  });

  it('records what it changes in the activity log of the organizations concerned, as the command line', async () => {
    await run(rt, 'member', 'set', { team: 'demo/spain', email: 'luis@demo.com', role: 'editor' });
    expect(await entries('member.role')).toEqual([{ org: 'demo', team: 'spain', actor_id: null, target: 'luis@demo.com', details: { role: 'editor', via: 'cli' } }]);

    // An installation admin acts in every organization: each one is told.
    await run(rt, 'org', 'create', { name: 'Other Co', id: 'other' });
    await run(rt, 'admin', 'grant', { email: 'eva@demo.com' });
    expect((await entries('installation_admin.grant')).map((e) => [e.org, e.target, e.details])).toEqual([
      ['demo', 'eva@demo.com', { via: 'cli' }],
      ['other', 'eva@demo.com', { via: 'cli' }],
    ]);

    // A reset link: the person's organizations; the link itself is printed, never recorded.
    await run(rt, 'user', 'reset-link', { email: 'luis@demo.com' });
    expect(out.join('\n')).toMatch(/https:\/\/bi\.example\.com\/reset\//);
    const reset = await entries('person.reset_link');
    expect(reset.map((e) => e.org)).toEqual(['demo']);
    expect(JSON.stringify(reset)).not.toMatch(/reset\//);

    // A token: made and revoked, by its prefix, never the token.
    await run(rt, 'token', 'create', { team: 'demo/spain', email: 'luis@demo.com', name: 'script' });
    const [made] = await entries('token.create');
    expect(made).toMatchObject({ org: 'demo', team: 'spain', details: { email: 'luis@demo.com', via: 'cli' } });
    await run(rt, 'token', 'revoke', { prefix: made!.target });
    expect(await entries('token.revoke')).toMatchObject([{ team: 'spain', target: made!.target, details: { email: 'luis@demo.com', via: 'cli' } }]);
    const token = out.find((l) => /^\s+pt_/.test(l))?.trim() ?? '';
    expect(token.length).toBeGreaterThan(made!.target.length);
    expect(JSON.stringify(await world.db.query('SELECT details, target FROM audit_log'))).not.toContain(token);
  });

  it('runs each family of commands: teams, areas, connections, plugins and the overview', async () => {
    rt.serverPlugins ??= { kinds: [], formats: [] } as unknown as Runtime['serverPlugins'];
    out.length = 0;
    await run(rt, 'team', 'create', { org: 'demo', name: 'Mexico' });
    await run(rt, 'team', 'rename', { team: 'demo/mexico', name: 'México', id: 'mx' });
    await run(rt, 'area', 'create', { team: 'demo/spain', name: 'North' });
    await run(rt, 'area', 'add', { team: 'demo/spain', area: 'north', email: 'luis@demo.com' });
    // The connection the world made: the stand-in lists sales_es and hr with Spain's password.
    await run(rt, 'connection', 'databases', { team: 'demo/spain', name: 'replica', databases: 'sales_es,hr' });
    await run(rt, 'connection', 'limits', { team: 'demo/spain', name: 'replica', timeout: '20', rows: '500', 'at-once': '2' });
    await run(rt, 'connection', 'test', { team: 'demo/spain', name: 'replica' });
    await run(rt, 'plugin', 'disable', { team: 'demo/spain', plugin: 'maps' });
    await run(rt, 'plugin', 'list', {});
    await run(rt, 'show', '', {});
    const said = out.join('\n');
    for (const line of [
      'Team created: Mexico (demo/mexico)',
      'Team renamed: México (demo/mx)',
      'Area created: North (north)',
      'Added to the area.',
      'Team demo/spain will use: sales_es, hr.',
      'Connection "replica": 20 s and 500 rows per query, 2 at once.',
      'Connection works. Tables visible to the team: 2.',
      'Plugin maps disabled for demo/spain.',
    ]) expect(said).toContain(line);
    expect(said).toMatch(/^maps \S+: /m);
    expect(said).toContain('  Team México (demo/mx)');
    expect(said).toContain('    Area North (north): 1 member(s)');
    expect(said).toMatch(/Connection replica: clickhouse http:\/\/ch\.local:8123 as reader_es; databases: sales_es, hr/);
    // What changed is in the activity log too.
    const updates = (await entries('connection.update')).map((e) => e.details);
    expect(updates).toHaveLength(2);
    expect(updates).toEqual(
      expect.arrayContaining([
        { databases: ['sales_es', 'hr'], via: 'cli' },
        { timeout_ms: 20_000, max_rows: 500, at_once: 2, via: 'cli' },
      ]),
    );
    // A command that needs an option says which.
    await expect(run(rt, 'team', 'rename', { team: 'demo/mx' })).rejects.toThrow('Give a new --id, a new --name, or both.');
  });

  it('runs the admin commands: admins, people, members, a new connection and a plugin back on', async () => {
    out.length = 0;
    const said = () => out.join('\n');
    const admins = async () => (await world.db.query<{ email: string }>('SELECT email FROM users WHERE is_admin ORDER BY email')).map((r) => r.email);

    // Installation admins: the last one stays.
    await run(rt, 'admin', 'grant', { email: 'ana@demo.com' });
    await run(rt, 'admin', 'revoke', { email: 'eva@demo.com' });
    expect(await admins()).toEqual(['ana@demo.com']);
    expect((await entries('installation_admin.revoke')).map((e) => [e.org, e.target]).sort()).toEqual([
      ['demo', 'eva@demo.com'],
      ['other', 'eva@demo.com'],
    ]);
    await expect(run(rt, 'admin', 'revoke', { email: 'ana@demo.com' })).rejects.toThrow('The installation needs at least one admin.');
    await expect(run(rt, 'admin', 'grant', { email: 'nobody@demo.com' })).rejects.toThrow('Nobody has the email nobody@demo.com.');

    // Organization admins: added, refused when the last, removed once another is there.
    const orgAdmins = async () =>
      (await world.db.query<{ email: string }>(
        `SELECT u.email FROM organization_admins a JOIN users u ON u.id = a.user_id JOIN organizations o ON o.id = a.organization_id WHERE o.slug = 'other' ORDER BY u.email`,
      )).map((r) => r.email);
    await run(rt, 'org', 'admin-add', { org: 'other', email: 'luis@demo.com' });
    await expect(run(rt, 'org', 'admin-remove', { org: 'other', email: 'luis@demo.com' })).rejects.toThrow('An organization needs at least one admin.');
    await run(rt, 'org', 'admin-add', { org: 'other', email: 'eva@demo.com' });
    await run(rt, 'org', 'admin-remove', { org: 'other', email: 'luis@demo.com' });
    expect(await orgAdmins()).toEqual(['eva@demo.com']);
    expect((await entries('org_admin.add')).map((e) => `${e.org} ${e.target}`).sort()).toEqual(['other eva@demo.com', 'other luis@demo.com']);
    expect((await entries('org_admin.remove')).map((e) => [e.org, e.target])).toEqual([['other', 'luis@demo.com']]);

    // A person: created, given a password from USER_PASSWORD, then two-step sign-in turned off.
    await run(rt, 'user', 'create', { email: 'Rosa@Demo.com', name: 'Rosa' });
    expect(said()).toContain('Person created: Rosa <rosa@demo.com>. Set a password with: user password --email rosa@demo.com');
    await expect(run(rt, 'user', 'create', { email: 'rosa@demo.com', name: 'Rosa' })).rejects.toThrow('Someone already has the email rosa@demo.com.');
    await run(rt, 'member', 'set', { team: 'demo/spain', email: 'rosa@demo.com', role: 'viewer' });
    vi.stubEnv('USER_PASSWORD', 'a long enough password 42');
    try {
      await run(rt, 'user', 'password', { email: 'rosa@demo.com' });
    } finally {
      vi.unstubAllEnvs();
    }
    const [rosa] = await world.db.query<{ id: string; has_password: boolean }>("SELECT id, password_hash IS NOT NULL AS has_password FROM users WHERE email = 'rosa@demo.com'");
    expect(rosa?.has_password).toBe(true);
    expect((await entries('person.password_set')).map((e) => [e.org, e.target])).toEqual([['demo', 'rosa@demo.com']]);
    await world.db.query("UPDATE users SET totp_secret = 'sealed', totp_enabled_at = now() WHERE id = $1", [rosa!.id]);
    await run(rt, 'user', 'two-factor-off', { email: ' ROSA@demo.com ' });
    expect((await world.db.query('SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1', [rosa!.id]))[0]).toEqual({ totp_secret: null, totp_enabled_at: null });
    expect((await entries('member.two_factor_reset')).map((e) => [e.org, e.target])).toEqual([['demo', 'rosa@demo.com']]);
    await expect(run(rt, 'user', 'two-factor-off', { email: 'nobody@demo.com' })).rejects.toThrow('No one has the email nobody@demo.com.');

    // A member removed: their tokens for that team stop working.
    await run(rt, 'token', 'create', { team: 'demo/spain', email: 'rosa@demo.com', name: 'rosa script' });
    await run(rt, 'member', 'remove', { team: 'demo/spain', email: 'rosa@demo.com' });
    expect(said()).toContain('Member removed. Their tokens for that team stop working.');
    expect(await world.db.query("SELECT 1 FROM team_members m JOIN users u ON u.id = m.user_id WHERE u.email = 'rosa@demo.com'")).toEqual([]);
    expect(await entries('member.remove')).toMatchObject([{ org: 'demo', team: 'spain', target: 'rosa@demo.com' }]);
    await expect(run(rt, 'member', 'set', { team: 'demo/spain', email: 'rosa@demo.com', role: 'owner' })).rejects.toThrow(/The role must be one of:/);

    // A connection: the password from CONNECTION_PASSWORD, the databases checked against what the credential reaches.
    vi.stubEnv('CONNECTION_PASSWORD', 'secret-spain');
    try {
      await expect(run(rt, 'connection', 'create', { team: 'demo/spain', name: 'archive', url: 'http://ch.local:8123', user: 'reader_es', databases: 'sales_es,sales_co' })).rejects.toThrow(
        'The credential does not reach: sales_co.',
      );
      await run(rt, 'connection', 'create', { team: 'demo/spain', name: 'archive', url: 'http://ch.local:8123', user: 'reader_es', databases: 'sales_es', timeout: '15' });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(said()).toContain('The credential reaches 2 database(s): sales_es, hr');
    expect(said()).toContain('Warning: the credential also reaches hr. The platform will only use sales_es');
    expect(said()).toContain('Connection "archive" saved in demo/spain. The password is stored encrypted.');
    const [archive] = await world.db.query<{ settings: Record<string, unknown>; databases: string[] }>("SELECT settings, databases FROM connections WHERE name = 'archive'");
    expect(archive).toMatchObject({ settings: { username: 'reader_es', timeoutMs: 15_000 }, databases: ['sales_es'] });
    expect(JSON.stringify(await world.db.query("SELECT * FROM connections WHERE name = 'archive'"))).not.toContain('secret-spain');
    expect(await entries('connection.create')).toMatchObject([{ team: 'spain', target: 'archive', details: { kind: 'clickhouse', databases: ['sales_es'], via: 'cli' } }]);

    // A plugin turned off by the earlier command comes back on.
    await run(rt, 'plugin', 'enable', { team: 'demo/spain', plugin: 'maps' });
    expect(said()).toContain('Plugin maps enabled for demo/spain.');
    expect(await entries('plugin.enable')).toMatchObject([{ team: 'spain', target: 'maps' }]);
  });

  it('says so when the command is unknown', async () => {
    await expect(run(rt, 'member', 'promote', {})).rejects.toThrow(/Unknown command: member promote/);
  });
});
