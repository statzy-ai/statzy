import type { BetaToolResultBlockParam, BetaToolUseBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { computeOver } from '../../connectors/files.js';
import { log } from '../../log.js';
import type { AppTools } from '../../apps/toolbox.js';
import type { ModelTool } from '../../apps/search.js';
import type { ChatEvent, HelperModel, ToolBox, ToolOutput, TurnDeps, TurnInput } from '../agent.js';
import {
  AnalysisAnswerSchema,
  answerProblems,
  COMPUTE,
  COMPUTE_MS,
  COMPUTE_ROWS,
  ComputeSchema,
  EVIDENCE_ROWS,
  evidenceFrom,
  evidenceLine,
  EVIDENCE_TOOLS,
  MAX_VISUALS_PER_TURN,
  SHOW_VISUAL,
  SUBMIT_ANALYSIS,
  VisualSchema,
  visualProblems,
} from '../analysis.js';
import type { FileRef } from '../conversations.js';
import { planProblems, PlanSchema, planView, ProposalsSchema, SUBMIT_PLAN, SUBMIT_PROPOSALS, type Proposals, type WizardPhase } from '../create.js';
import { DELEGATE, explore, helperBudget, helperResult, MAX_DELEGATIONS_PER_TURN, parseDelegate, type ExploreRun } from '../delegate.js';
import { MAX_PROPOSALS_PER_TURN, parseProposal, PLATFORM_ACTIONS, proposeAction, REMEMBER, SCHEDULE_ACTIONS } from '../platform-actions.js';
import type { AgentProfile } from '../profiles.js';
import { costOf, recordUsage } from '../settings.js';
import { cutAdviceFor, DASHBOARD_TOOLS, RUN_ALONE, teamData } from '../tool-policy.js';
import type { TurnSpend } from './budget.js';
import { StepSaves, type TurnChanges } from './changes.js';

/** Tool results longer than this are cut before they reach the model. */
export const MAX_TOOL_RESULT_CHARS = 60_000;
/**
 * A dashboard document is let through whole: a page holds up to 200,000
 * characters (more once written as JSON), and a page read in part gets
 * rewritten without the blocks that were never seen.
 */
const MAX_DASHBOARD_RESULT_CHARS = 600_000;

/** A tool result short enough for the model; a dashboard document goes whole. */
export function clip(tool: string, text: string): string {
  const max = tool === 'get_dashboard' ? MAX_DASHBOARD_RESULT_CHARS : MAX_TOOL_RESULT_CHARS;
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n[Cut: ${text.length - max} more characters. ${cutAdviceFor(tool)}]`;
}

/** The side question of a delegate call, for the web app. */
function taskOf(input: unknown): { task?: string } {
  const task = (input as { task?: unknown } | null)?.task;
  return typeof task === 'string' ? { task } : {};
}

/** The reasons a call's input does not have the shape a schema wants, in one line. */
const issues = (error: { issues: { path: PropertyKey[]; message: string }[] }) => error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');

/** What a turn's tools work with: whose turn it is, what it may use, and where results and spending go. */
export interface TurnToolsContext {
  deps: TurnDeps;
  input: TurnInput;
  turn: number;
  emit: (e: ChatEvent) => void;
  signal: AbortSignal;
  profile: AgentProfile;
  /** The creation wizard's step ('build' outside the wizard). */
  phase: WizardPhase;
  box: ToolBox;
  apps: AppTools;
  /** The model side questions go to, when this conversation may hand them to helpers. */
  helper: HelperModel | undefined;
  /** The tools a helper reads with. */
  helperTools: ExploreRun['tools'];
  spend: TurnSpend;
  changes: TurnChanges;
  /** The tools the current call offered: only those run. */
  offered: () => ModelTool[];
  /** How a helper's model is asked: the request it is sent, and what of its answer is sent back (agent.ts). */
  helperCalls: Pick<ExploreRun, 'request' | 'replay'>;
}

/**
 * The tools of one turn: every call the model asked for in a step is run and
 * answered, the platform's own tools (an analysis's answer, the wizard's plan,
 * compute, visuals, helpers, proposals) here and the rest in the MCP tool box
 * or the team's applications. What follows each run (pictures kept, evidence
 * numbered, the web app told, a saved draft recorded) happens in the model's
 * order.
 */
export class TurnTools {
  /** The answer is delivered (an analysis, the wizard's plan or proposals): the turn ends without another call. */
  answered = false;
  /** Helpers started in this turn. */
  delegations = 0;
  /** Schedules and notes proposed in this turn. */
  private proposals = 0;
  /** Visuals shown in this turn (show_visual). */
  private shownVisuals = 0;

  constructor(private readonly c: TurnToolsContext) {}

  private get creating(): boolean {
    return this.c.input.conversation.mode === 'create';
  }

  /**
   * Runs every tool the model asked for in one step and returns their results, to answer them all in one message.
   * Reads asked for together run together; a write runs alone, in the model's order, after everything before it.
   */
  async step(toolUses: BetaToolUseBlock[]): Promise<BetaToolResultBlockParam[]> {
    const results: BetaToolResultBlockParam[] = [];
    const saves = new StepSaves();
    for (let i = 0; i < toolUses.length; ) {
      let j = i + 1;
      if (!RUN_ALONE.has(toolUses[i]!.name)) while (j < toolUses.length && !RUN_ALONE.has(toolUses[j]!.name)) j++;
      const batch = toolUses.slice(i, j);
      const outs = await Promise.all(batch.map((use) => this.run(use, saves)));
      // Then, one at a time in the model's order: evidence numbers, notices and changes.
      for (let k = 0; k < batch.length; k++) results.push(await this.finish(batch[k]!, outs[k]!, saves));
      i = j;
    }
    return results;
  }

  /** One tool the model asked for: the platform's own, or one of the MCP tools. */
  private async run(use: BetaToolUseBlock, saves: StepSaves): Promise<ToolOutput> {
    const { profile, spend, apps, box, signal, input } = this.c;
    const deliverTool = profile.deliver;
    if (spend.lastCall && use.name !== deliverTool) return { text: `The budget is spent: only ${deliverTool} can run now.`, isError: true };
    // Only a tool this call offered runs: one of another kind of conversation (propose_delivery in an analysis), or a
    // name the model made up, is refused before anything is dispatched by its name.
    if (!this.c.offered().some((t) => t.name === use.name)) {
      return { text: profile.refuses(use.name) ?? `There is no tool "${use.name.slice(0, 64)}" in this conversation.`, isError: true };
    }
    if (use.name === SUBMIT_ANALYSIS) return this.submit(use.input);
    if (use.name === SHOW_VISUAL) return this.showVisual(use.input);
    if (use.name === DELEGATE) return this.delegateTo(use);
    if (use.name === COMPUTE && !input.unattended) return this.compute(use.input);
    if (PLATFORM_ACTIONS.has(use.name)) return this.propose(use);
    if (apps.has(use.name)) {
      try {
        return await apps.call(use.name, use.input, signal, use.id);
      } catch (err) {
        return { text: `The tool failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    }
    if (this.creating && (use.name === SUBMIT_PLAN || use.name === SUBMIT_PROPOSALS)) return this.deliver(use.name, use.input);
    // What this kind of conversation may not use (the analysis assistant and the wizard's plan only read).
    const refused = profile.refuses(use.name);
    if (refused) return { text: refused, isError: true };
    try {
      return await box.call(use.name, saves.rebase(use.name, use.input), signal);
    } catch (err) {
      return { text: `The tool failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }

  /** What follows a tool's run, in the model's order: its evidence number, the notice to the web app and the change it saved. */
  private async finish(use: BetaToolUseBlock, result: ToolOutput, saves: StepSaves): Promise<BetaToolResultBlockParam> {
    const { deps, input, turn, emit, profile } = this.c;
    const { conversations } = deps;
    const conv = input.conversation;
    let out = result;
    let evidence: string | undefined;
    // Pictures are kept with the conversation like attached files, once; the result refers to them.
    const pictures: string[] = [];
    if (!out.isError && out.images?.length) {
      try {
        for (const [i, image] of out.images.entries()) {
          const size = Math.floor((image.data.length * 3) / 4);
          pictures.push((await conversations.addFile(conv.id, { name: `${use.name}-${i + 1}.jpg`, media_type: image.mediaType, kind: 'image', size, data: image.data })).id);
        }
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        out = { ...out, text: `${out.text}\n[${out.images.length - pictures.length} of the pictures could not be kept with this conversation: ${why} Tell the person to start a new conversation to look at the dashboard again.]` };
      }
    }
    // A query result becomes evidence the answer can cite: its number is the platform's line, above the data.
    const data = profile.evidence && !out.isError ? (out.evidence ?? (EVIDENCE_TOOLS.has(use.name) ? evidenceFrom(out.text) : null)) : null;
    if (data) evidence = await conversations.addEvidence(conv.id, turn, use.name, use.input, data);
    emit({
      type: 'tool_done',
      id: use.id,
      ok: !out.isError,
      ...(evidence ? { evidence } : {}),
      ...(pictures.length ? { images: pictures } : {}),
      ...(use.name === DELEGATE ? taskOf(use.input) : {}),
      ...(out.kept?.length ? { kept: out.kept } : {}),
    });
    if (out.action) emit({ type: 'action', id: use.id, action: out.action });
    // Shown in the model's order, whichever check ended first.
    if (out.visual && !out.isError) emit({ type: 'visual', visual: out.visual });
    if (!out.isError && DASHBOARD_TOOLS.has(use.name)) {
      const saved = await this.c.changes.note(out.text);
      if (saved) saves.saved(saved.name, saved.version);
    }
    // What came from the team's databases goes between data marks; cut first, so the end mark is always there.
    const text = `${evidence ? `${evidenceLine(evidence)}\n` : ''}${teamData(use.name, clip(use.name, out.text), out.isError)}`;
    // Stored with references to the pictures; the model gets the pictures themselves (Conversations.withFiles).
    const content = pictures.length ? ([{ type: 'text', text }, ...pictures.map((id): FileRef => ({ type: 'platform_file', id }))] as unknown as BetaToolResultBlockParam['content']) : text;
    return { type: 'tool_result' as const, tool_use_id: use.id, content, ...(out.isError ? { is_error: true } : {}) };
  }

  /** SQL over results the conversation already has, in a sandbox; the result becomes evidence (stored by finish). */
  private async compute(raw: unknown): Promise<ToolOutput> {
    const { deps, input, signal } = this.c;
    const parsed = ComputeSchema.safeParse(raw);
    if (!parsed.success) return { text: `The call does not have the expected shape: ${issues(parsed.error)}`, isError: true };
    const { sql, inputs, allow_partial: partial } = parsed.data;
    const tables = [];
    let cut = false;
    for (const id of [...new Set(inputs)]) {
      let e: Awaited<ReturnType<typeof deps.conversations.evidence>>;
      try {
        e = await deps.conversations.evidence(input.conversation.id, id);
      } catch {
        return { text: `There is no evidence ${id} in this conversation.`, isError: true };
      }
      if (e.truncated && !partial) {
        return {
          text: `${id} was cut (only its first rows are kept), so totals over it would be wrong. Aggregate in the database with run_query instead, or call compute again with allow_partial: true and say the result is partial.`,
          isError: true,
        };
      }
      cut ||= e.truncated;
      tables.push({ name: id.toLowerCase(), columns: e.columns, rows: e.rows });
    }
    try {
      const result = await computeOver(tables, sql, { timeoutMs: COMPUTE_MS, maxRows: COMPUTE_ROWS, signal });
      const data = { columns: result.columns, rows: result.rows.slice(0, EVIDENCE_ROWS), truncated: result.truncated || cut || result.rows.length > EVIDENCE_ROWS };
      return { text: JSON.stringify({ columns: result.columns, rows: result.rows, truncated: data.truncated, ...(cut ? { partial: true } : {}) }), isError: false, evidence: data };
    } catch (err) {
      return { text: err instanceof Error ? err.message : String(err), isError: true };
    }
  }

  /**
   * A side question handed to a helper: a loop of its own that only reads, with the model of the explore task.
   * What it reads is kept as evidence of this conversation; what it spends counts in this answer's budget.
   */
  private async delegateTo(use: BetaToolUseBlock): Promise<ToolOutput> {
    const { deps, input, turn, signal, helper, helperTools, box, spend } = this.c;
    const { services, who, conversations } = deps;
    const conv = input.conversation;
    if (!helper) return { text: `${DELEGATE} is not available in this conversation.`, isError: true };
    const parsed = parseDelegate(use.input);
    if ('error' in parsed) return { text: parsed.error, isError: true };
    if (this.delegations >= MAX_DELEGATIONS_PER_TURN) return { text: `At most ${MAX_DELEGATIONS_PER_TURN} helpers per answer: go on yourself.`, isError: true };
    const limit = helperBudget(parsed.budget, spend.left());
    if (!limit) return { text: "Too little of this answer's budget is left for a helper: go on yourself.", isError: true };
    // Its place is taken before it runs: helpers asked for together run side by side.
    this.delegations += 1;
    const result = await explore({
      task: parsed.task,
      budget: limit,
      context: input.context ?? conv.last_context ?? null,
      model: helper.model,
      ...this.c.helperCalls,
      tools: helperTools,
      call: (name, args) => box.call(name, args, signal),
      clip,
      keep: (tool, args, data) => conversations.addEvidence(conv.id, turn, tool, args, data),
      bill: async (usage, call) => {
        const cost = costOf(usage, helper.modelName, helper.price);
        await recordUsage(services.db, {
          organizationId: who.organizationId,
          teamId: who.teamId,
          userId: who.userId,
          conversationId: conv.id,
          model: helper.modelName,
          cost,
          provider: helper.provider,
          purpose: deps.purpose ?? 'explore',
          modelId: helper.modelId,
          durationMs: call.durationMs,
          stop: call.stop,
        }).catch((e: unknown) => log.error('ai', 'could not record usage', e));
        return cost.usd;
      },
      signal,
    });
    spend.usd += result.usd;
    await conversations
      .addDelegation(conv.id, { turn, toolUseId: use.id, task: parsed.task, model: helper.modelName, ...result })
      .catch((err: unknown) => log.error('ai', 'could not record a helper', err));
    return { ...helperResult(result), kept: result.evidence };
  }

  /** A schedule the assistant proposes: kept as an action the person confirms or rejects on a card. */
  private async propose(use: BetaToolUseBlock): Promise<ToolOutput> {
    const { deps, input, turn } = this.c;
    const { services, who } = deps;
    const conv = input.conversation;
    if (input.unattended || conv.shared_at !== null) return { text: `${use.name} is not available in this conversation.`, isError: true };
    if (who.role === 'viewer' && SCHEDULE_ACTIONS.has(use.name)) return { text: 'Viewers do not set up schedules: tell the person to ask an editor or a lead of the team.', isError: true };
    if (this.proposals >= MAX_PROPOSALS_PER_TURN) return { text: `At most ${MAX_PROPOSALS_PER_TURN} proposals per answer.`, isError: true };
    const parsed = parseProposal(use.name, use.input);
    if ('error' in parsed) return { text: parsed.error, isError: true };
    this.proposals += 1;
    const action = await proposeAction(services.db, { conversationId: conv.id, turn, toolUseId: use.id, teamId: who.teamId, tool: use.name, args: parsed.args });
    return {
      text:
        use.name === REMEMBER
          ? 'Proposed: the person sees the note on a card and confirms or rejects it; you learn which with their next message. Do not say it is remembered.'
          : 'Proposed: the person sees it on a card and confirms or rejects it; you learn which with their next message. Do not say it is set up.',
      isError: false,
      action,
    };
  }

  /** Checks a visual against the conversation's evidence and shows it under the answer. */
  private async showVisual(raw: unknown): Promise<ToolOutput> {
    const parsed = VisualSchema.safeParse(raw);
    if (!parsed.success) return { text: `The visual does not have the expected shape: ${issues(parsed.error)}`, isError: true };
    if (this.shownVisuals >= MAX_VISUALS_PER_TURN) return { text: `At most ${MAX_VISUALS_PER_TURN} visuals per answer: say the rest in words.`, isError: true };
    // Its place is taken before the check: visuals asked for together run side by side.
    this.shownVisuals += 1;
    const index = await this.c.deps.conversations.evidenceIndex(this.c.input.conversation.id);
    const problems = visualProblems(parsed.data, index.columns, 'The visual', index.cut);
    if (problems.length) {
      this.shownVisuals -= 1;
      return { text: problems.join('\n'), isError: true };
    }
    return { text: 'Shown to the person in the chat.', isError: false, visual: parsed.data };
  }

  /** Checks the analysis answer against the evidence and shows it. */
  private async submit(raw: unknown): Promise<{ text: string; isError: boolean }> {
    const { deps, input, emit } = this.c;
    if (input.conversation.mode !== 'analysis') return { text: 'submit_analysis is only for analyses.', isError: true };
    const parsed = AnalysisAnswerSchema.safeParse(raw);
    if (!parsed.success) return { text: `The answer does not have the expected shape: ${issues(parsed.error)}`, isError: true };
    const index = await deps.conversations.evidenceIndex(input.conversation.id);
    const problems = answerProblems(parsed.data, index.columns, index.cut);
    if (input.requireAlert && !parsed.data.alert) {
      problems.push('This question runs on a schedule and says when the person wants an email: add alert, with holds (whether the data shows it now) and why.');
    }
    if (problems.length) return { text: `Fix these and call submit_analysis again:\n- ${problems.join('\n- ')}`, isError: true };
    this.answered = true;
    emit({ type: 'analysis', answer: parsed.data });
    return { text: 'The answer is shown to the person.', isError: false };
  }

  /** The wizard's plan or proposals: checked, then shown to the person; that ends the step. */
  private async deliver(name: string, raw: unknown): Promise<{ text: string; isError: boolean }> {
    const { deps, input, emit, phase } = this.c;
    const { services, who, conversations } = deps;
    const submitTool = phase === 'propose' ? SUBMIT_PROPOSALS : SUBMIT_PLAN;
    const planning = this.creating && phase !== 'build';
    if (name !== submitTool || !planning) {
      return {
        text: phase === 'build' ? 'The plan was approved: build the dashboard now.' : `This is the ${phase} step: call ${submitTool}.`,
        isError: true,
      };
    }
    const shape = (name === SUBMIT_PLAN ? PlanSchema : ProposalsSchema).safeParse(raw);
    if (!shape.success) return { text: `It does not have the expected shape: ${issues(shape.error)}`, isError: true };
    if (name === SUBMIT_PROPOSALS) {
      this.answered = true;
      emit({ type: 'proposals', proposals: (shape.data as { proposals: Proposals }).proposals });
      return { text: 'The proposals are shown to the person, who picks one.', isError: false };
    }
    const plan = shape.data as Parameters<typeof planView>[2];
    const problems = await planProblems(services.db, who.teamId, plan, who.role !== 'viewer');
    if (problems.length) return { text: `Fix these and call submit_plan again:\n- ${problems.join('\n- ')}`, isError: true };
    this.answered = true;
    await conversations.update(input.conversation.id, { retitle: plan.title });
    emit({ type: 'plan', plan: await planView(services.db, who.teamId, plan) });
    return { text: 'The plan is shown to the person, who will correct it or approve it.', isError: false };
  }
}
