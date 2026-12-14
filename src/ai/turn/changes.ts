import type { Dashboards } from '../../dashboards/service.js';
import { diffDashboards } from '../../dashboards/diff.js';
import { log } from '../../log.js';
import type { Conversations } from '../conversations.js';
import type { ChatEvent } from '../agent.js';
import { LOCAL_EDITS } from '../tool-policy.js';

/**
 * The drafts one step of the turn saved, per dashboard: the draft the first
 * save was made on, and the latest. Edits of one dashboard asked for together
 * all name the draft the model read, which the first of them replaced; each one
 * after the first goes on top of the assistant's own save of this step, and only
 * while nobody else saved in between (the service checks that).
 */
export class StepSaves {
  private readonly saves = new Map<string, { from: number; to: number }>();

  /** A tool's input, moved onto this step's own latest save when it names a draft this step replaced. */
  rebase(tool: string, input: unknown): unknown {
    // A whole new document (save_dashboard) is never moved this way: it would drop the other edits.
    if (!LOCAL_EDITS.has(tool) || !input || typeof input !== 'object') return input;
    const edit = input as { name?: unknown; base_version?: unknown };
    const saves = typeof edit.name === 'string' ? this.saves.get(edit.name) : undefined;
    if (!saves || typeof edit.base_version !== 'number' || edit.base_version < saves.from || edit.base_version >= saves.to) return input;
    return { ...edit, base_version: saves.to };
  }

  /** A save of this step: version follows the latest one (or starts a new run on top of someone else's). */
  saved(name: string, version: number): void {
    const before = this.saves.get(name);
    this.saves.set(name, { from: before && before.to === version - 1 ? before.from : version - 1, to: version });
  }
}

/**
 * The dashboards a turn changed: each draft the assistant saved is recorded for
 * undo, and the web app is told which blocks changed since the turn began.
 */
export class TurnChanges {
  /** Per dashboard: the version before the assistant's first save in this turn. */
  private readonly firstVersion = new Map<string, number>();

  constructor(
    private readonly o: {
      boards: Dashboards;
      conversations: Conversations;
      conversationId: string;
      turn: number;
      emit: (e: ChatEvent) => void;
    },
  ) {}

  /** A dashboard tool's result: when it saved a draft, which one (and it is recorded); otherwise null. */
  async note(resultText: string): Promise<{ name: string; version: number } | null> {
    const { boards, conversations, conversationId, turn, emit } = this.o;
    let saved: { name?: unknown; version?: unknown; status?: unknown };
    try {
      saved = JSON.parse(resultText) as typeof saved;
    } catch {
      return null;
    }
    if (typeof saved.name !== 'string' || typeof saved.version !== 'number' || saved.status === 'unchanged') return null;
    const done = { name: saved.name, version: saved.version };
    try {
      const after = await boards.version(saved.name, saved.version);
      const from = saved.version - 1;
      if (!this.firstVersion.has(saved.name)) this.firstVersion.set(saved.name, from);
      const start = this.firstVersion.get(saved.name)!;
      const before = start >= 1 ? (await boards.version(saved.name, start)).doc : null;
      const stepBefore = from >= 1 ? (await boards.version(saved.name, from)).doc : null;
      await conversations.recordChange({
        conversationId,
        turn,
        dashboardId: after.id,
        from,
        to: saved.version,
        blocks: diffDashboards(stepBefore, after.doc),
      });
      await conversations.update(conversationId, { dashboardId: after.id });
      emit({ type: 'change', dashboard: saved.name, title: after.title, from: start, to: saved.version, blocks: diffDashboards(before, after.doc) });
    } catch (err) {
      log.error('ai', 'could not record a change', err);
    }
    return done;
  }
}
