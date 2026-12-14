import { afterEach, describe, expect, it, vi } from 'vitest';
import { stopNotice, TurnSpend } from '../src/ai/turn/budget.js';
import { StepSaves } from '../src/ai/turn/changes.js';

/**
 * The parts of a turn that keep their own state (src/ai/turn): what it may
 * spend, and the drafts one step saved. The loop that uses them is tested
 * through runTurn (assistant*.test.ts).
 */
describe('what a turn may spend', () => {
  const budget = { steps: 10, usd: 1, seconds: 100 };
  const delivering = { deliver: 'submit_analysis', warnOnSteps: true };
  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes on inside its limits and warns once, past three quarters of its money', () => {
    const spend = new TurnSpend(budget, delivering);
    expect(spend.beforeStep(0, { answered: false, afterAnswer: false })).toBeNull();
    expect(spend.warnNow(0, false)).toBe(false);
    spend.usd = 0.8;
    expect(spend.beforeStep(1, { answered: false, afterAnswer: false })).toBeNull();
    expect(spend.warnNow(1, true)).toBe(false);
    expect(spend.warnNow(1, false)).toBe(true);
    expect(spend.warnNow(2, false)).toBe(false);
  });

  it('warns a request to build only for money and time, not for steps', () => {
    const building = new TurnSpend(budget, { deliver: null, warnOnSteps: false });
    building.beforeStep(8, { answered: false, afterAnswer: false });
    expect(building.warnNow(8, false)).toBe(false);
    const analysis = new TurnSpend(budget, delivering);
    analysis.beforeStep(8, { answered: false, afterAnswer: false });
    expect(analysis.warnNow(8, false)).toBe(true);
  });

  it('gives a turn that delivers one last call, then stops with the limit that ran out', () => {
    const spend = new TurnSpend(budget, delivering);
    spend.usd = 1;
    expect(spend.beforeStep(3, { answered: false, afterAnswer: false })).toBe('last');
    // The last call broke off: asked again, it still goes.
    expect(spend.beforeStep(3, { answered: false, afterAnswer: false })).toBeNull();
    spend.lastAnswered = true;
    expect(spend.beforeStep(4, { answered: false, afterAnswer: false })).toEqual({ stop: 'budget' });
    // The warning was spent on the last call.
    expect(spend.warnNow(4, false)).toBe(false);
  });

  it('stops at once when nothing delivers, the answer is in, or the model goes on with its own answer', () => {
    expect(new TurnSpend(budget, { deliver: null, warnOnSteps: false }).beforeStep(10, { answered: false, afterAnswer: false })).toEqual({ stop: 'max_steps' });
    expect(new TurnSpend(budget, delivering).beforeStep(10, { answered: true, afterAnswer: false })).toEqual({ stop: 'max_steps' });
    expect(new TurnSpend(budget, delivering).beforeStep(10, { answered: false, afterAnswer: true })).toEqual({ stop: 'max_steps' });
  });

  it('counts time from the start of the turn, and leaves a helper what is left', () => {
    vi.useFakeTimers();
    const spend = new TurnSpend(budget, delivering);
    spend.usd = 0.25;
    vi.advanceTimersByTime(80_000);
    expect(spend.left()).toEqual({ usd: 0.75, seconds: 20 });
    expect(spend.beforeStep(1, { answered: false, afterAnswer: false })).toBeNull();
    expect(spend.warnNow(1, false)).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(spend.beforeStep(2, { answered: false, afterAnswer: false })).toBe('last');
  });

  it('tells the person which limit stopped it, in the words of its kind of conversation', () => {
    expect(stopNotice('max_steps', { budgetNotice: 'budget' }).code).toBe('max_steps');
    expect(stopNotice('budget', { budgetNotice: 'budget' }).code).toBe('budget');
    expect(stopNotice('budget', { budgetNotice: 'turn_budget' }).code).toBe('turn_budget');
  });
});

describe('the drafts a step saved', () => {
  it('moves a later edit of the same step onto the step’s own latest save', () => {
    const saves = new StepSaves();
    const edit = { name: 'sales', base_version: 4, block: 'Revenue' };
    expect(saves.rebase('edit_dashboard_block', edit)).toBe(edit);
    saves.saved('sales', 5);
    saves.saved('sales', 6);
    expect(saves.rebase('edit_dashboard_block', edit)).toEqual({ ...edit, base_version: 6 });
    // A draft the step did not replace, another dashboard, or a whole new document is left as asked.
    expect(saves.rebase('edit_dashboard_block', { ...edit, base_version: 6 })).toEqual({ ...edit, base_version: 6 });
    expect(saves.rebase('edit_dashboard_block', { ...edit, name: 'costs' })).toEqual({ ...edit, name: 'costs' });
    expect(saves.rebase('save_dashboard', edit)).toBe(edit);
  });

  it('starts again on top of a save that did not follow its own', () => {
    const saves = new StepSaves();
    saves.saved('sales', 5);
    // Someone else saved 6; the assistant's next save is 7.
    saves.saved('sales', 7);
    expect(saves.rebase('edit_dashboard_block', { name: 'sales', base_version: 4 })).toEqual({ name: 'sales', base_version: 4 });
    expect(saves.rebase('edit_dashboard_block', { name: 'sales', base_version: 6 })).toEqual({ name: 'sales', base_version: 7 });
  });
});
