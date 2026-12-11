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

  it('says so when the command is unknown', async () => {
    await expect(run(rt, 'member', 'promote', {})).rejects.toThrow(/Unknown command: member promote/);
  });
});
