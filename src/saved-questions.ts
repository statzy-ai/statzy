import { randomUUID } from 'node:crypto';
import type { Principal } from './auth.js';
import type { Db } from './db.js';
import { UserError } from './errors.js';
import type { SavedQuestion } from './shared/api/chat.js';
import { MAX_MESSAGE_CHARS } from './shared/limits.js';

export type { SavedQuestion } from './shared/api/chat.js';

/**
 * Questions a person keeps to ask the assistant again (CHAT-12): their own
 * words, starred on a message of theirs, in a team. Theirs alone: nobody else
 * sees them, and the assistant never writes one. The team's questions to
 * start from are the reference questions a lead chooses (verified-answers.ts).
 */

/** Questions a person keeps at most, in a team. */
export const MAX_SAVED_QUESTIONS = 30;

const iso = (v: string | Date) => new Date(v).toISOString();
const MODES = ['build', 'analysis'] as const;

/** The person's saved questions in their team, newest first. */
export async function savedQuestions(db: Db, who: Principal): Promise<SavedQuestion[]> {
  const rows = await db.query<{ id: string; text: string; mode: SavedQuestion['mode']; created_at: string | Date }>(
    'SELECT id, text, mode, created_at FROM saved_questions WHERE user_id = $1 AND team_id = $2 ORDER BY created_at DESC, id',
    [who.userId, who.teamId],
  );
  return rows.map((r) => ({ id: r.id, text: r.text, mode: r.mode, created_at: iso(r.created_at) }));
}

/** Keeps a question of the person's; the same words again are the same question (and keep their place). */
export async function saveQuestion(db: Db, who: Principal, input: { text: unknown; mode: unknown }): Promise<SavedQuestion> {
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) throw new UserError('Write the question to keep.', 'invalid', 'saved.empty');
  if (text.length > MAX_MESSAGE_CHARS) {
    throw new UserError(`A question is at most ${MAX_MESSAGE_CHARS} characters.`, 'invalid', 'chat.too_long', { max: MAX_MESSAGE_CHARS });
  }
  const mode = (MODES as readonly unknown[]).includes(input.mode) ? (input.mode as SavedQuestion['mode']) : 'build';
  return db.transaction(async (tx) => {
    const [known] = await tx.query<{ id: string; mode: SavedQuestion['mode']; created_at: string | Date }>(
      'SELECT id, mode, created_at FROM saved_questions WHERE user_id = $1 AND team_id = $2 AND md5(text) = md5($3) AND text = $3',
      [who.userId, who.teamId, text],
    );
    if (known) return { id: known.id, text, mode: known.mode, created_at: iso(known.created_at) };
    const [{ n }] = (await tx.query<{ n: number | string }>('SELECT count(*) AS n FROM saved_questions WHERE user_id = $1 AND team_id = $2', [who.userId, who.teamId])) as [
      { n: number | string },
    ];
    if (Number(n) >= MAX_SAVED_QUESTIONS) {
      throw new UserError(`You keep ${MAX_SAVED_QUESTIONS} questions already. Remove one to keep another.`, 'invalid', 'saved.too_many', { max: MAX_SAVED_QUESTIONS });
    }
    const id = randomUUID();
    const [row] = await tx.query<{ created_at: string | Date }>(
      'INSERT INTO saved_questions (id, user_id, team_id, text, mode) VALUES ($1, $2, $3, $4, $5) RETURNING created_at',
      [id, who.userId, who.teamId, text, mode],
    );
    return { id, text, mode, created_at: iso(row!.created_at) };
  });
}

/** Lets go of one of the person's saved questions; another's, or one gone, is not found. */
export async function removeSavedQuestion(db: Db, who: Principal, id: string): Promise<void> {
  const rows = /^[0-9a-f-]{36}$/i.test(id)
    ? await db.query('DELETE FROM saved_questions WHERE id = $1 AND user_id = $2 AND team_id = $3 RETURNING id', [id, who.userId, who.teamId])
    : [];
  if (!rows.length) throw new UserError('That saved question is not there any more.', 'not_found', 'saved.not_found');
}
