import { deleteConnection, getConnection, MAX_QUERIES_AT_ONCE } from '../../../admin.js';
import { UserError } from '../../../errors.js';
import { createAgent, deleteAgent, findAgent, rotateAgentToken } from '../../../agents/service.js';
import { checkConnection, createCheckedConnection, setAreaCredential, testConnection, updateCheckedConnection, type ConnectionChange } from '../../../connections.js';
import { body, str, type ApiApp } from '../../kit.js';
import { clearAreaAccess } from '../../../connection-access.js';
import { createExtract, deleteExtract, listExtracts, queueExtractRun, updateExtract } from '../../../extracts.js';
import { principalFor } from '../../../auth.js';
import { list, int, type AdminContext } from './context.js';
import type { AgentToken, ConnectionReach, DatasetExtract } from '../../../shared/api/admin.js';

/** Administration of a team's data: connections, agents, access by area and scheduled extracts. */
export function dataAdminRoutes(app: ApiApp, k: AdminContext) {
  const { services, options, db, pool, guarded, managedTeam, audited } = k;

  /** A connection change as the administration sends it: limits in seconds, rows and queries at once; `agent` present means it changes. */
  const changeOf = (b: Record<string, unknown>): ConnectionChange => {
    const timeout = int(b['timeout_s'], 'The time limit', 1, 600);
    return {
      name: str(b, 'name'),
      url: str(b, 'url'),
      username: str(b, 'username'),
      password: str(b, 'password'),
      ...('agent' in b ? { agent: typeof b['agent'] === 'string' ? b['agent'] : null } : {}),
      databases: list(b['databases']),
      timeoutMs: timeout ? timeout * 1000 : undefined,
      maxRows: int(b['max_rows'], 'The row limit', 1, 1_000_000),
      maxConcurrent: int(b['max_concurrent'], 'The limit of queries at once', 1, MAX_QUERIES_AT_ONCE),
    };
  };

  app.post(
    '/api/admin/teams/:org/:team/connections/check',
    audited('connection.check'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      return c.json((await checkConnection(services, team, changeOf(await body(c)), { signal: c.req.raw.signal })) satisfies ConnectionReach);
    }),
  );

  app.post(
    '/api/admin/teams/:org/:team/connections',
    audited('connection.create'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const change = changeOf(await body(c));
      const { extra } = await createCheckedConnection(services, team, { ...change, name: change.name ?? '', url: change.url ?? '' });
      return c.json({ ok: true, extra } satisfies { ok: true; extra: string[] });
    }),
  );

  app.patch(
    '/api/admin/teams/:org/:team/connections/:name',
    audited('connection.update'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const { extra } = await updateCheckedConnection(services, team, c.req.param('name') ?? '', changeOf(await body(c)));
      return c.json({ ok: true, extra } satisfies { ok: true; extra: string[] });
    }),
  );

  app.post(
    '/api/admin/teams/:org/:team/connections/:name/test',
    audited('connection.test'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const { missing, extra } = await testConnection(services, team, c.req.param('name') ?? '');
      return c.json({ ok: true, missing, extra } satisfies { ok: true; missing: string[]; extra: string[] });
    }),
  );

  app.delete(
    '/api/admin/teams/:org/:team/connections/:name',
    audited('connection.delete'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const gone = await deleteConnection(db, { team, name: c.req.param('name') ?? '' });
      pool.forget(gone.id);
      return c.json({ ok: true });
    }),
  );

  // Database agents: programs the team runs in a network the platform cannot reach. The token is shown once.
  app.post(
    '/api/admin/teams/:org/:team/agents',
    audited('agent.create'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      // With the platform's public address, which the agent calls: the browser's may be one only the admin reaches.
      return c.json({ ...(await createAgent(db, { teamId: team.id, name: str(await body(c), 'name') ?? '', by: s.userId })), url: options.publicUrl } satisfies AgentToken);
    }),
  );

  app.post(
    '/api/admin/teams/:org/:team/agents/:name/token',
    audited('agent.token'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const agent = await findAgent(db, team.id, c.req.param('name') ?? '');
      const rotated = await rotateAgentToken(db, team.id, agent.name);
      // A request the old token keeps open ends now, with nothing.
      pool.relay.release(agent.id);
      return c.json({ ...rotated, url: options.publicUrl } satisfies AgentToken);
    }),
  );

  app.delete(
    '/api/admin/teams/:org/:team/agents/:name',
    audited('agent.delete'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const agent = await findAgent(db, team.id, c.req.param('name') ?? '');
      await deleteAgent(db, team.id, agent.name);
      pool.relay.release(agent.id);
      return c.json({ ok: true });
    }),
  );

  // How an area's members query a connection: a database user of its own, whose privileges and
  // row policies the database enforces, or no access. The user is tried before it is saved.
  app.put(
    '/api/admin/teams/:org/:team/connections/:name/access/:area',
    audited('connection.access'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const b = await body(c);
      const { access, missing } = await setAreaCredential(services, team, {
        connection: c.req.param('name') ?? '',
        area: c.req.param('area') ?? '',
        access: b['access'],
        username: str(b, 'username'),
        password: str(b, 'password'),
        by: s.userId,
      });
      return c.json({ access, missing } satisfies { access: 'own' | 'none'; missing: string[] });
    }),
  );

  app.delete(
    '/api/admin/teams/:org/:team/connections/:name/access/:area',
    audited('connection.access_clear'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const conn = await getConnection(db, team, c.req.param('name') ?? '');
      await clearAreaAccess(db, { teamId: team.id, conn, area: c.req.param('area') ?? '' });
      pool.forget(conn.id);
      return c.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- extracts

  // A dataset saved on a schedule into a table of imported files: a history, or a copy of a slow source.
  const filesOf = () => {
    if (!services.files) throw new UserError('This installation has no imported files.', 'invalid', 'import.unavailable');
    return services.files;
  };

  app.get(
    '/api/admin/teams/:org/:team/extracts',
    guarded(async (c, s) => c.json({ extracts: await listExtracts(db, (await managedTeam(c, s.userId)).id) } satisfies { extracts: DatasetExtract[] })),
  );

  app.post(
    '/api/admin/teams/:org/:team/extracts',
    audited('extract.create'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      filesOf();
      const who = await principalFor(db, s.userId, team.id);
      if (!who) throw new UserError('Join the team to set an extract: it runs as you may read its dataset.', 'invalid', 'extract.not_member');
      const b = await body(c);
      return c.json({
        extract: await createExtract(db, who, {
          dataset: b['dataset'],
          table: b['table'],
          mode: b['mode'],
          every_minutes: b['every_minutes'],
          keep_days: b['keep_days'],
          incremental: b['incremental'],
        }),
      } satisfies { extract: DatasetExtract });
    }),
  );

  app.patch(
    '/api/admin/teams/:org/:team/extracts/:id',
    audited('extract.update'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      const b = await body(c);
      const input = { every_minutes: b['every_minutes'], keep_days: b['keep_days'], paused: b['paused'], read_from: b['read_from'] };
      // Reading again from a value takes the rows from it out of the table first.
      return c.json({ extract: await updateExtract(db, team.id, c.req.param('id') ?? '', input, input.read_from === undefined ? undefined : filesOf()) } satisfies { extract: DatasetExtract });
    }),
  );

  app.delete(
    '/api/admin/teams/:org/:team/extracts/:id',
    audited('extract.delete'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      await deleteExtract(db, filesOf(), team.id, c.req.param('id') ?? '', c.req.query('table') === 'drop');
      return c.json({ ok: true });
    }),
  );

  app.post(
    '/api/admin/teams/:org/:team/extracts/:id/run',
    audited('extract.run'),
    guarded(async (c, s) => {
      const team = await managedTeam(c, s.userId);
      // Run now in the background, and the next run a whole interval from now: the page shows it running and asks
      // again until it ends, rather than one request held for as long as the run takes.
      return c.json({ extract: await queueExtractRun({ ...services, files: filesOf() }, c.req.param('id') ?? '', team.id) } satisfies { extract: DatasetExtract });
    }),
  );
}
