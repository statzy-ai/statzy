import type { Principal } from '../auth.js';
import { runTurn } from '../ai/agent.js';
import type { ModelCall } from '../ai/types.js';
import type { AnalysisAnswer } from '../ai/analysis.js';
import { Conversations } from '../ai/conversations.js';
import { modelFor } from '../ai/models.js';
import { contextMessage } from '../ai/prompt.js';
import { resolveModel } from '../ai/registry.js';
import { listGuides } from '../guides.js';
import { log } from '../log.js';
import type { McpServices } from '../mcp.js';
import type { Language } from '../shared/languages.js';
import { todayIn } from '../shared/template.js';
import { claimTurn } from '../turns.js';
import { teamRegion } from '../workspace.js';
import { alertFacts, type AlertMail } from './mail.js';

/**
 * The assistant's explanation of an alert that fired (FEAT-5): one analysis, asked as the person who set the alert,
 * read-only and within the budget of any question, seeded with what the check found (the figure, how it moved, the
 * day and what the team's calendar says about it) and the dashboard it belongs to. At most once a day per alert,
 * claimed first so two processes never ask it twice; it never holds the alert back: one that cannot be explained in
 * time goes out without it. The run is a conversation of that person's, as a scheduled question's is.
 */

/** How long the assistant may look before the alert goes out without its explanation. */
export const EXPLAIN_LIMIT_MS = 5 * 60_000;
/** Findings the email carries under the conclusion; the rest are in the investigation. */
const FINDINGS_SHOWN = 3;

export interface AlertExplanation {
  conclusion: string;
  findings: string[];
  conversationId: string;
}

/** Claims today's explanation of an alert: false when it had one in the last day. */
async function claim(services: McpServices, scheduleId: string): Promise<boolean> {
  const rows = await services.db.query(
    `UPDATE dashboard_schedules SET explained_at = now() WHERE id = $1 AND (explained_at IS NULL OR explained_at <= now() - interval '23 hours') RETURNING id`,
    [scheduleId],
  );
  return rows.length > 0;
}

/** The question asked: what fired, as the email says it, and the recipe "Explain this change" gives a person. */
export function explainQuestion(input: { title: string; slug: string; alert: AlertMail }): string {
  const facts = alertFacts(input.alert, { locale: 'en', timeZone: 'UTC', language: 'en' });
  return [
    `An alert on the dashboard ${JSON.stringify(input.title)} (${input.slug}) fired:`,
    ...facts.map((f) => `- ${f}`),
    'Why did it happen? Read the dashboard to find the data behind the figure, compare it with the period before, break the change down by the dimensions that matter, find the days it happened on, check the team’s calendar for those days, and say which part explains most of it.',
  ].join('\n');
}

export async function explainAlert(
  services: McpServices,
  who: Principal,
  input: { scheduleId: string; title: string; slug: string; alert: AlertMail; language: Language; model?: ((apiKey: string) => ModelCall) | undefined },
): Promise<AlertExplanation | null> {
  const { db } = services;
  const creds = await resolveModel(db, services.pool.box, { organizationId: who.organizationId, role: 'scheduled' });
  if (!creds) return null;
  if (!(await claim(services, input.scheduleId))) return null;
  const conversations = new Conversations(db, who);
  const conv = await conversations.create({ model: creds.model, dashboardId: null, mode: 'analysis' });
  const turn = await claimTurn(db, { conversationId: conv.id, userId: who.userId, teamId: who.teamId });
  if (typeof turn === 'string') {
    // The person's own answers take every place now: no explanation this time, and tomorrow may.
    await conversations.remove(conv.id);
    await db.query('UPDATE dashboard_schedules SET explained_at = NULL WHERE id = $1', [input.scheduleId]);
    return null;
  }
  const got: { answer: AnalysisAnswer | null } = { answer: null };
  try {
    const region = await teamRegion(services, who.teamId);
    const guides = await listGuides(db, who.teamId);
    const context = [
      contextMessage({
        language: input.language,
        ...(guides.length ? { guides } : {}),
        region: { today: todayIn(region.timeZone), timeZone: region.timeZone, currency: region.currency, locale: region.locale },
      }),
      `- An alert the person set on the dashboard "${input.slug}" fired, and asks why: the person is not here to reply. Do not ask a question back: take the most sensible reading, say so in unverified, and answer with submit_analysis.`,
    ].join('\n');
    await runTurn(
      {
        services,
        who,
        conversations,
        model: modelFor(creds, input.model),
        modelName: creds.model,
        modelId: creds.modelId,
        provider: creds.provider,
        ...(creds.price ? { price: creds.price } : {}),
      },
      { conversation: conv, text: explainQuestion(input), context, unattended: true },
      (e) => {
        if (e.type === 'analysis') got.answer = e.answer;
      },
      AbortSignal.timeout(EXPLAIN_LIMIT_MS),
    );
  } catch (err) {
    log.error('schedules', 'An alert could not be explained', err, { schedule: input.scheduleId });
  } finally {
    await turn.release();
  }
  const answer = got.answer;
  if (!answer) return null;
  return { conclusion: answer.conclusion, findings: answer.findings.slice(0, FINDINGS_SHOWN).map((f) => f.text), conversationId: conv.id };
}
