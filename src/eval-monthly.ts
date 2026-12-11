import { canManageTeam } from './access.js';
import { principalFor } from './auth.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import { referenceCounts, startEval, type EvalAi } from './evals.js';
import type { McpServices } from './mcp.js';
import { modelChoices } from './ai/registry.js';
import { log } from './log.js';
import { notify, teamLeads } from './notifications.js';

/**
 * The monthly check of the assistant (FEAT-16): a team that turns it on has its verified answers asked again on the
 * first of each month, with the model its analyses use then, as the person who turned it on, each new answer
 * compared with the figures a lead approved. The team's leads find in the bell how many came back the same. A run
 * costs what any evaluation does (at most the verified questions times an analysis's budget, from the team's
 * budget) and does not start once the month's budget is spent. Whoever turned it on must still manage the team:
 * when they no longer do, it turns itself off and the leads are told.
 */

export interface MonthlyChecks {
  on: boolean;
  /** Who turned it on: the questions run with their access. */
  by: string | null;
  last_run_at: string | null;
}

/** The states a monthly check tells: how its answers came back, or why it did not run. */
export type MonthlyState = 'same' | 'differs' | 'incomplete' | 'budget' | 'no_model' | 'failed' | 'off';

export async function monthlyChecks(db: Db, teamId: string): Promise<MonthlyChecks> {
  const [row] = await db.query<{ name: string; last_run_at: Date | string | null }>(
    'SELECT u.name, m.last_run_at FROM eval_monthly m JOIN users u ON u.id = m.user_id WHERE m.team_id = $1',
    [teamId],
  );
  return { on: Boolean(row), by: row?.name ?? null, last_run_at: row?.last_run_at ? new Date(row.last_run_at).toISOString() : null };
}

/** Turns the monthly check on, to run as this person (in the team, with verified answers to ask), or off. */
export async function setMonthlyChecks(db: Db, input: { teamId: string; userId: string; on: boolean }): Promise<MonthlyChecks> {
  if (!input.on) {
    await db.query('DELETE FROM eval_monthly WHERE team_id = $1', [input.teamId]);
    return monthlyChecks(db, input.teamId);
  }
  if (!(await principalFor(db, input.userId, input.teamId))) {
    throw new UserError('Only a member of the team can ask its questions again: they run with your access to its data.', 'invalid', 'eval.not_member');
  }
  if (!(await referenceCounts(db, input.teamId)).verified) {
    throw new UserError('The team has no verified answers yet: a lead verifies one in Analysis, on a reference question.', 'invalid', 'eval.no_verified');
  }
  // Turned on by someone else while on: it runs as them from now on, and when it last ran stays.
  await db.query('INSERT INTO eval_monthly (team_id, user_id) VALUES ($1, $2) ON CONFLICT (team_id) DO UPDATE SET user_id = $2', [input.teamId, input.userId]);
  return monthlyChecks(db, input.teamId);
}

/** A month began since it last ran, or since it was turned on, in the installation's time zone. */
const DUE = `date_trunc('month', $1::timestamptz AT TIME ZONE $2) > coalesce(last_run_at, turned_on_at) AT TIME ZONE $2`;

/**
 * Starts the monthly checks that are due, one team after another, each claimed first so two processes never run
 * the same; returns how many ran. Waits for each run to end, so the teams' questions do not all run at once.
 */
export async function runDueMonthlyChecks(services: McpServices, ai: EvalAi = {}, now = new Date()): Promise<number> {
  const { db } = services;
  const zone = services.timeZone ?? 'UTC';
  const due = await db.query<{ team_id: string }>(`SELECT team_id FROM eval_monthly WHERE ${DUE} ORDER BY turned_on_at LIMIT 50`, [now, zone]);
  let ran = 0;
  for (const d of due) {
    const [claimed] = await db.query<{ user_id: string }>(`UPDATE eval_monthly SET last_run_at = $1 WHERE team_id = $3 AND ${DUE} RETURNING user_id`, [now, zone, d.team_id]);
    if (!claimed) continue;
    try {
      if (await runOne(services, d.team_id, claimed.user_id, ai)) ran += 1;
    } catch (err) {
      log.error('evals', 'a monthly check failed', err, { team: d.team_id });
    }
  }
  return ran;
}

async function runOne(services: McpServices, teamId: string, userId: string, ai: EvalAi): Promise<boolean> {
  const { db } = services;
  const [team] = await db.query<{ path: string }>("SELECT o.slug || '/' || t.slug AS path FROM teams t JOIN organizations o ON o.id = t.organization_id WHERE t.id = $1", [teamId]);
  const href = `/admin/t/${team?.path ?? ''}?tab=evals`;
  const leads = await teamLeads(db, teamId);
  const tell = (state: MonthlyState, more: Record<string, string> = {}) =>
    notify(db, { userIds: [...new Set([...leads, userId])], teamId, kind: 'assistant.checks', subject: { href, state, ...more } });
  const who = (await canManageTeam(db, userId, teamId)) ? await principalFor(db, userId, teamId) : null;
  if (!who) {
    // Whoever turned it on left the team or no longer manages it: the questions would run with nobody's access.
    await db.query('DELETE FROM eval_monthly WHERE team_id = $1 AND user_id = $2', [teamId, userId]);
    await notify(db, { userIds: leads, teamId, kind: 'assistant.checks', subject: { href, state: 'off' } });
    return false;
  }
  const model = (await modelChoices(db, { organizationId: who.organizationId, teamId })).defaults.analysis;
  if (!model) {
    await tell('no_model');
    return false;
  }
  let started: Awaited<ReturnType<typeof startEval>>;
  try {
    started = await startEval(services, who, { modelId: model.id, repeats: 1, reason: 'monthly' }, ai);
  } catch (err) {
    // No verified answer left to ask: nothing to tell this month.
    if (err instanceof UserError && err.code === 'eval.no_verified') return false;
    await tell(err instanceof UserError && err.code === 'eval.no_budget' ? 'budget' : 'failed', { model: model.label });
    if (!(err instanceof UserError)) throw err;
    return false;
  }
  await started.done;
  const [r] = await db.query<{ same: number; verified: number; stopped: boolean }>(
    `SELECT count(*) FILTER (WHERE x.verdict = 'same')::int AS same, count(x.verdict)::int AS verified, r.stopped
       FROM eval_runs r LEFT JOIN eval_results x ON x.run_id = r.id WHERE r.id = $1 GROUP BY r.stopped`,
    [started.id],
  );
  const counts = { model: model.label, unchanged: String(r?.same ?? 0), verified: String(r?.verified ?? 0) };
  await tell(r?.stopped ? 'incomplete' : r && r.same === r.verified ? 'same' : 'differs', counts);
  return true;
}

/** Looks for monthly checks that are due once an hour. The timer never keeps the process alive. */
export function startMonthlyChecks(services: McpServices, everyMs = 60 * 60_000): NodeJS.Timeout {
  let running = false;
  const once = async () => {
    if (running) return;
    running = true;
    try {
      await runDueMonthlyChecks(services);
    } catch (err) {
      log.error('evals', 'the monthly checks failed', err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void once(), everyMs);
  timer.unref();
  return timer;
}
