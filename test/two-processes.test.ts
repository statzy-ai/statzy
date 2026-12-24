import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ModelCall } from '../src/ai/agent.js';
import type { Principal } from '../src/auth.js';
import type { Mailer, MailMessage } from '../src/mail.js';
import type { McpServices } from '../src/mcp.js';

/** What leaves over the network, for both processes: caught here. */
const posted: string[] = [];
vi.mock('../src/outbound.js', async (original) => ({
  ...(await original<typeof import('../src/outbound.js')>()),
  outboundFetch: vi.fn(async (url: string | URL) => {
    posted.push(String(url));
    // A receiver takes a moment: the other process looks meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 60));
    return new Response('store,target\nNorth,10\n', { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8' } });
  }),
}));

const { addOrganizationAdmin } = await import('../src/access.js');
const { audit } = await import('../src/audit.js');
const { authenticate } = await import('../src/auth.js');
const { saveAiSettings } = await import('../src/ai/registry.js');
const { recordUsage, setTeamAiLimit } = await import('../src/ai/settings.js');
const { createChannel } = await import('../src/channels.js');
const { channelEvent } = await import('../src/channel-queue.js');
const { setChecks } = await import('../src/dataset-checks.js');
const { Dashboards } = await import('../src/dashboards/service.js');
const { ConnectorPool } = await import('../src/connectors/pool.js');
const { createExtract } = await import('../src/extracts.js');
const { importFromAddress } = await import('../src/files/sources.js');
const { Investigations } = await import('../src/investigations/service.js');
const { enqueue, requeueStale, trimJobs } = await import('../src/jobs.js');
const { MAIL_RETRY_JOB } = await import('../src/mail-retry.js');
const { Schedules } = await import('../src/schedules/service.js');
const { Workspace } = await import('../src/workspace.js');
const { buildWorld, DATASET, fakeFactory, sampleDashboard } = await import('./helpers.js');
const { message } = await import('./support/model.js');

/**
 * Two server processes on one database, each running the background work of src/main.ts: whatever comes due is done
 * once. The second process is a second copy of the server's modules, with its own memory and its own name on the jobs
 * it takes. Both look every few milliseconds instead of every minute.
 *
 * Something new that runs on a timer gets its case here.
 */

/** The timers of one process. */
async function processOf() {
  vi.resetModules();
  const [schedules, investigations, budget, retries, extracts, files, sinks, health, schema, checks, connections, monthly, push, channels, housekeeping, turns, { log }] = await Promise.all([
    import('../src/schedules/service.js'),
    import('../src/investigations/service.js'),
    import('../src/ai/budget.js'),
    import('../src/mail-retry.js'),
    import('../src/extracts.js'),
    import('../src/files/sources.js'),
    import('../src/audit-sink.js'),
    import('../src/dataset-health.js'),
    import('../src/dataset-schema.js'),
    import('../src/dataset-checks.js'),
    import('../src/connections.js'),
    import('../src/eval-monthly.js'),
    import('../src/push.js'),
    import('../src/channel-events.js'),
    import('../src/housekeeping.js'),
    import('../src/turns.js'),
    import('../src/log.js'),
  ]);
  return { schedules, investigations, budget, retries, extracts, files, sinks, health, schema, checks, connections, monthly, push, channels, housekeeping, log, name: turns.PROCESS_ID };
}
type Process = Awaited<ReturnType<typeof processOf>>;

const EVERY_MS = 15;
let world: Awaited<ReturnType<typeof buildWorld>>;
let services: McpServices & { files: NonNullable<McpServices['files']> };
let ana: Principal;
let processes: [Process, Process];
/** Whose database user was asked for its powers. */
const reviewed: string[] = [];
const outbox: MailMessage[] = [];
const mailer: Mailer = {
  send: async (m) => {
    outbox.push(m);
    await new Promise((resolve) => setTimeout(resolve, 30));
  },
};
/** Starts a timer in both processes, waits for what it should do, lets them look a few times more, and stops them. */
async function both(start: (p: Process) => NodeJS.Timeout, done: () => Promise<unknown> | void) {
  const timers = processes.map(start);
  try {
    await vi.waitFor(done, { timeout: 15_000, interval: 20 });
    await new Promise((resolve) => setTimeout(resolve, 20 * EVERY_MS));
  } finally {
    timers.forEach((t) => clearInterval(t));
  }
}
const jobs = (kind: string) => world.db.query<{ state: string; attempt: number }>('SELECT state, attempt FROM jobs WHERE kind = $1 ORDER BY created_at', [kind]);
/** Due a minute ago, to the microsecond, as the database keeps a time of its own. */
const DUE = "date_trunc('second', now()) - interval '1 minute' + interval '0.123456 seconds'";

beforeAll(async () => {
  world = await buildWorld({ rows: (sql) => (sql.includes('pt_rows') ? [[2, 2]] : sql.includes('newest') ? [['2026-12-01', 7]] : Array.from({ length: 7 }, (_, i) => [`campaign_${i}`, i * 10])) });
  const plain = fakeFactory(world.calls, (sql) => (sql.includes('pt_rows') ? [[2, 2]] : sql.includes('newest') ? [['2026-12-01', 7]] : [['campaign_1', 10]]));
  const { fileConnector } = await import('../src/connectors/files.js');
  const pool = new ConnectorPool(
    {
      clickhouse: (settings, password, context) => ({
        ...plain(settings, password, context),
        credentialPowers: async () => {
          reviewed.push(password);
          await new Promise((resolve) => setTimeout(resolve, 30));
          return [];
        },
      }),
      files: (settings) => fileConnector(world.files, settings),
    },
    world.services.pool.box,
  );
  services = { ...world.services, pool, files: world.files };
  ana = (await authenticate(world.db, world.tokens.anaSpain))!;
  await addOrganizationAdmin(world.db, { organization: 'demo', email: 'ana@demo.com' });
  await new Workspace(services, ana).saveDataset(DATASET);
  const boards = new Dashboards(services, ana);
  const saved = await boards.save({ name: 'sales', doc: sampleDashboard(), source: 'web' });
  await boards.publish('sales', 'team', saved.version);
  processes = [await processOf(), await processOf()];
  expect(processes[0].name).not.toBe(processes[1].name);
}, 60_000);
afterAll(async () => {
  await world?.files.closeAll();
  await world?.db.close();
});

describe('two processes on one database', () => {
  it('send a delivery once', async () => {
    const s = await new Schedules(services, ana, mailer).create('sales', { frequency: 'weekly', weekday: 1, hour: 8, filters: {}, recipients: ['ana@demo.com', 'luis@demo.com'], attach_csv: false });
    outbox.length = 0;
    await world.db.query(`UPDATE dashboard_schedules SET next_run_at = ${DUE} WHERE id = $1`, [s.id]);
    await both((p) => p.schedules.startSchedules(services, mailer, undefined, EVERY_MS), async () => expect(await jobs('delivery')).toMatchObject([{ state: 'done' }]));
    expect(outbox.map((m) => m.to).sort()).toEqual(['ana@demo.com', 'luis@demo.com']);
    expect(await jobs('delivery')).toEqual([{ state: 'done', attempt: 1 }]);
  });

  it('tell a team’s month is nearly spent once, and send a message again once', async () => {
    await saveAiSettings(world.db, services.pool.box, { organizationId: ana.organizationId, userId: ana.userId, apiKey: 'sk-ant-test-0123456789abcdef' });
    await setTeamAiLimit(world.db, ana.teamId, 10);
    await recordUsage(world.db, { organizationId: ana.organizationId, teamId: ana.teamId, userId: ana.userId, conversationId: null, model: 'claude-opus-5-5', cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 8.5 } });
    outbox.length = 0;
    await both((p) => p.budget.startBudgetAlerts(services, mailer, EVERY_MS), () => expect(outbox).toHaveLength(1));
    expect(outbox.map((m) => m.to)).toEqual(['ana@demo.com']);

    outbox.length = 0;
    await enqueue(world.db, { kind: MAIL_RETRY_JOB, teamId: ana.teamId, payload: { message: { to: 'luis@demo.com', subject: 'A comment', text: 'x', html: 'x' } } });
    await both((p) => p.retries.startMailRetries(world.db, mailer, EVERY_MS), async () => expect(await jobs(MAIL_RETRY_JOB)).toMatchObject([{ state: 'done' }]));
    expect(outbox).toHaveLength(1);
  });

  it('ask a scheduled question once, also one asked for now', async () => {
    let asked = 0;
    const model = (): ModelCall => async (params) => {
      asked += 1;
      await new Promise((resolve) => setTimeout(resolve, 60));
      const input = { conclusion: 'Returns rose.', findings: [{ text: 'North returned most.', confidence: 'likely', evidence: [] }], ruled_out: [], unverified: [], next_step: '', visuals: [] };
      return message([{ type: 'tool_use', id: 'toolu_1', name: 'submit_analysis', input }], 'tool_use', { model: params.model, usage: { input_tokens: 10, output_tokens: 10 } });
    };
    const mine = new Investigations(services, ana, mailer);
    const { id } = await mine.create({ question: 'How did returns go?', frequency: 'weekly', weekday: 1, hour: 8, recipients: ['ana@demo.com'], language: 'en' });
    outbox.length = 0;
    // The time it is given is the database's own, to the microsecond.
    const now = await mine.runNow(id);
    expect(new Date(now.next_run_at!).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    await both((p) => p.investigations.startInvestigations(services, mailer, { model }, EVERY_MS), async () => expect(await jobs('investigation')).toMatchObject([{ state: 'done' }]));
    expect(asked).toBe(1);
    expect(outbox.map((m) => m.to)).toEqual(['ana@demo.com']);
    const [row] = await world.db.query<{ next_run_at: Date }>('SELECT next_run_at FROM analysis_schedules WHERE id = $1', [id]);
    expect(new Date(row!.next_run_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('run an extract once, and read an imported address again once', async () => {
    const { id } = await createExtract(world.db, ana, { dataset: 'sales_by_campaign', table: 'sales_history', mode: 'append', every_minutes: 60, keep_days: 7 });
    await world.db.query(`UPDATE dataset_extracts SET next_run_at = ${DUE} WHERE id = $1`, [id]);
    await both((p) => p.extracts.startExtracts(services, EVERY_MS), async () => expect(await jobs('extract')).toMatchObject([{ state: 'done' }]));
    expect(await jobs('extract')).toHaveLength(1);
    const { rows } = await new Workspace(services, ana).runQuery({ connection: 'files', sql: 'SELECT count(DISTINCT extracted_at) FROM sales_history' });
    expect(rows).toEqual([[1]]);

    await importFromAddress(services, ana, { url: 'https://files.example.com/targets.csv', table: 'targets', replace: false, every_minutes: 60 });
    posted.length = 0;
    await world.db.query(`UPDATE file_tables SET next_refresh_at = ${DUE} WHERE name = 'targets'`);
    await both((p) => p.files.startFileRefreshes(services, EVERY_MS), async () => expect(await jobs('file_refresh')).toMatchObject([{ state: 'done' }]));
    expect(posted).toEqual(['https://files.example.com/targets.csv']);
  });

  it('send the activity log once, and post an event to a channel once', async () => {
    const sealed = services.pool.box.seal(JSON.stringify({ url: 'https://logs.example.com/in', key: 'k'.repeat(32) }));
    const [{ last }] = (await world.db.query<{ last: number }>('SELECT coalesce(max(id), 0) AS last FROM audit_log')) as [{ last: number }];
    await world.db.query('INSERT INTO organization_audit_sinks (organization_id, host, secret, last_sent_id) VALUES ($1, $2, $3, $4)', [ana.organizationId, 'logs.example.com', sealed, last]);
    await audit(world.db, { organizationId: ana.organizationId, actorId: ana.userId, action: 'member.add', target: 'x@demo.com' });
    posted.length = 0;
    const sent = async () => (await world.db.query<{ ok: boolean }>('SELECT last_ok_at IS NOT NULL AS ok FROM organization_audit_sinks'))[0];
    await both((p) => p.sinks.startAuditSinks(services, EVERY_MS), async () => expect(await sent()).toEqual({ ok: true }));
    expect(posted).toEqual(['https://logs.example.com/in']);

    await world.db.query('UPDATE organizations SET channels_allowed = true WHERE id = $1', [ana.organizationId]);
    await createChannel(services, ana.teamId, ana.userId, { name: 'Ops', kind: 'webhook', url: 'https://hooks.example.com/ops', events: ['dataset.late'] });
    posted.length = 0;
    await channelEvent(world.db, { teamId: ana.teamId, event: 'dataset.late', href: '/data', subject: { dataset: 'sales_by_campaign' } });
    await both((p) => p.channels.startChannelEvents(services, EVERY_MS), async () => expect(await jobs('channel_event')).toEqual([{ state: 'done', attempt: 1 }]));
    expect(posted).toEqual(['https://hooks.example.com/ops']);

    await enqueue(world.db, { kind: 'push', subjectId: '00000000-0000-4000-8000-000000000001', teamId: ana.teamId });
    await both((p) => p.push.startPush(services, 'en-US', EVERY_MS), async () => expect(await jobs('push')).toEqual([{ state: 'done', attempt: 1 }]));
  });

  it('check a dataset’s freshness, columns and rules once, and a connection’s user once', async () => {
    const ws = new Workspace(services, ana);
    // A column of days, which the stand-in database does not give by itself.
    await world.db.query(`UPDATE datasets SET columns = columns || '[{"name": "day", "type": "Date"}]'::jsonb WHERE name = $1`, [DATASET.name]);
    await ws.setFreshness(DATASET.name, { column: 'day', within_hours: 24 });
    await setChecks(world.db, ws, DATASET.name, [{ kind: 'rows', min: 1 }]);
    const ago = "now() - interval '9 days'";
    const checkedNow = async (table: string) => (await world.db.query(`SELECT 1 FROM ${table} WHERE checked_at > now() - interval '1 hour' AND status <> 'checking'`)).length;
    for (const [table, start] of [
      ['dataset_health', (p: Process) => p.health.startDatasetHealth(services, EVERY_MS)],
      ['dataset_check_results', (p: Process) => p.checks.startDatasetChecks(services, EVERY_MS)],
    ] as const) {
      await world.db.query(`UPDATE ${table} SET checked_at = ${ago}, status = 'ok'`);
      world.calls.length = 0;
      await both(start, async () => expect(await checkedNow(table)).toBe(1));
      expect(world.calls, table).toHaveLength(1);
    }
    world.calls.length = 0;
    await both((p) => p.schema.startSchemaChecks(services, EVERY_MS), async () => expect(await checkedNow('dataset_schema')).toBe(1));
    expect(world.calls.length).toBeLessThanOrEqual(1);

    // An address that resolves: the review checks where it leads before it asks.
    await world.db.query(`UPDATE connections SET credential_checked_at = ${ago}, settings = settings || '{"url": "http://127.0.0.1:8123"}'::jsonb`);
    reviewed.length = 0;
    await both(
      (p) => p.connections.startCredentialReviews(services, EVERY_MS),
      async () => expect(await world.db.query("SELECT 1 FROM connections WHERE kind = 'clickhouse' AND credential_checked_at < now() - interval '1 day'")).toHaveLength(0),
    );
    expect(reviewed.sort()).toEqual(['secret-colombia', 'secret-spain']);
  });

  it('start the monthly check once, and clean up together without a failure', async () => {
    // The team has no verified answer: a run that starts finds nothing to ask, and says when it looked.
    await world.db.query("INSERT INTO eval_monthly (team_id, user_id, turned_on_at) VALUES ($1, $2, now() - interval '70 days')", [ana.teamId, ana.userId]);
    const ran = async () => (await world.db.query<{ at: string | null }>('SELECT last_run_at::text AS at FROM eval_monthly'))[0]!.at;
    let first: string | null = null;
    await both((p) => p.monthly.startMonthlyChecks(services, EVERY_MS), async () => expect((first ??= await ran())).not.toBeNull());
    expect(await ran()).toBe(first);

    await world.db.query("INSERT INTO rate_limits (key_hash, window_start, window_end, count) SELECT 'k' || n, now() - interval '2 hours', now() - interval '1 hour', 1 FROM generate_series(1, 50) n");
    const failed = processes.map((p) => vi.spyOn(p.log, 'error'));
    const swept = await Promise.all(processes.map((p) => p.housekeeping.sweep(world.db)));
    expect(await world.db.query('SELECT 1 FROM rate_limits WHERE window_end < now()')).toHaveLength(0);
    expect(swept.reduce((n, s) => n + s['rate_limits']!, 0)).toBe(50);
    for (const spy of failed) expect(spy).not.toHaveBeenCalled();
  });
});

describe('a job whose process stopped', () => {
  const running = async (kind: string, since: string) => {
    const id = (await enqueue(world.db, { kind, teamId: ana.teamId }))!;
    await world.db.query(`UPDATE jobs SET state = 'running', attempt = 1, locked_by = 'gone', heartbeat_at = now() - interval '${since}' WHERE id = $1`, [id]);
    return async () => (await world.db.query<{ state: string }>('SELECT state FROM jobs WHERE id = $1', [id]))[0]!.state;
  };

  it('is only given up by the loop that runs its kind, which knows how many attempts it has', async () => {
    const mail = await running('mail.test', '10 minutes');
    // The loops that never try again look first: the message is not theirs to give up.
    expect(await requeueStale(world.db, [{ kind: 'delivery', maxAttempts: 1 }])).toBe(0);
    expect(await mail()).toBe('running');
    expect(await requeueStale(world.db, [{ kind: 'mail.test', maxAttempts: 4 }])).toBe(1);
    expect(await mail()).toBe('queued');
  });

  it('is given up after a day when no loop runs its kind any more', async () => {
    const [recent, old] = [await running('kind.gone', '20 hours'), await running('kind.gone', '25 hours')];
    await trimJobs(world.db);
    expect([await recent(), await old()]).toEqual(['running', 'dead']);
  });
});
