import type { Migration } from './types.js';

export default {
  version: 115,
  sql: `
-- Questions a person keeps to ask the assistant again, in a team: their own words, starred on a message of theirs.
-- Theirs alone; the chat offers them before anything is asked and in its / menu.
CREATE TABLE saved_questions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  text text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('build', 'analysis')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Once each: the same words starred again are the same question (by a hash: a question can be long).
CREATE UNIQUE INDEX saved_questions_once ON saved_questions (user_id, team_id, md5(text));
CREATE INDEX saved_questions_team ON saved_questions (team_id);
`,
} satisfies Migration;
