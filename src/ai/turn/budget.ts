import { BUDGET_WARNING } from '../analysis.js';
import type { AgentProfile, TurnBudget } from '../profiles.js';
import type { ChatEvent } from '../agent.js';

/** Which limit of a turn ran out: its steps, or its money or time. */
export type Overrun = 'max_steps' | 'budget';

/**
 * What one turn may spend (its profile's steps, dollars and seconds) and what it
 * has spent: when the model is told the end is near, and the last call an
 * analysis or the wizard's plan gets to deliver its answer instead of ending
 * with nothing. Helpers' spending counts here too.
 */
export class TurnSpend {
  readonly started = Date.now();
  /** Dollars spent so far, the helpers' included. */
  usd = 0;
  /** The model was told the end is near (or given its last call). */
  private warned = false;
  /** The budget ran out and the turn goes on with one call that may only deliver the answer. */
  lastCall = false;
  /** That last call came back (with or without the answer). */
  lastAnswered = false;
  /** Which limit ran out, told to the person when no answer came of the last call. */
  overrun: Overrun = 'max_steps';
  /** Seconds since the turn started, as of the start of the current step. */
  private elapsedAtStep = 0;

  constructor(
    readonly budget: TurnBudget,
    private readonly profile: Pick<AgentProfile, 'deliver' | 'warnOnSteps'>,
  ) {}

  /**
   * Before a step: stop (with the limit that ran out), go on with one last call that may only deliver the answer, or
   * go on. answered: the answer was delivered; afterAnswer: the model goes on with its own paused answer, so no note
   * can come in between.
   */
  beforeStep(step: number, o: { answered: boolean; afterAnswer: boolean }): { stop: Overrun } | 'last' | null {
    const elapsed = (Date.now() - this.started) / 1000;
    this.elapsedAtStep = elapsed;
    const over = step >= this.budget.steps ? 'max_steps' : this.usd >= this.budget.usd || elapsed >= this.budget.seconds ? 'budget' : null;
    // The last call, asked again after it broke off, still goes.
    if (!over || (this.lastCall && !this.lastAnswered)) return null;
    if (!this.profile.deliver || this.lastCall || o.answered || o.afterAnswer) return { stop: this.lastCall ? this.overrun : over };
    this.lastCall = true;
    this.overrun = over;
    this.warned = true;
    return 'last';
  }

  /**
   * Whether the model is told now that the end is near: once a turn, never on its first step or after a paused answer.
   * An analysis (or the plan) is told when any limit runs low; a request to build only when its money or time does,
   * its steps being a separate, older limit.
   */
  warnNow(step: number, afterAnswer: boolean): boolean {
    if (this.warned || step === 0 || afterAnswer) return false;
    const near =
      this.usd >= this.budget.usd * BUDGET_WARNING ||
      this.elapsedAtStep >= this.budget.seconds * BUDGET_WARNING ||
      (this.profile.warnOnSteps && step >= this.budget.steps - 3);
    if (near) this.warned = true;
    return near;
  }

  /** What is left of the turn's money and time, for a helper. */
  left(): { usd: number; seconds: number } {
    return { usd: this.budget.usd - this.usd, seconds: this.budget.seconds - (Date.now() - this.started) / 1000 };
  }
}

/** What the person is told when a limit stops the turn. */
export function stopNotice(code: Overrun, profile: Pick<AgentProfile, 'budgetNotice'>): Extract<ChatEvent, { type: 'notice' }> {
  if (code === 'max_steps') return { type: 'notice', code, message: 'The assistant took too many steps and was stopped. Ask it to continue if needed.' };
  return profile.budgetNotice === 'budget'
    ? { type: 'notice', code, message: 'This question used up its budget, so the analysis stopped. Ask a narrower question, or ask it to continue.' }
    : { type: 'notice', code: 'turn_budget', message: 'This request used up its budget, so the assistant stopped. Ask it to continue if needed.' };
}
