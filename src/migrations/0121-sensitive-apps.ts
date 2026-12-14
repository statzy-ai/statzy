import type { Migration } from './types.js';

export default {
  version: 121,
  sql: `
-- The applications whose sensitive tools answered in a conversation. A tool of another application then runs only
-- when the person confirms its arguments, so what a sensitive tool said cannot be sent out through it unseen.
ALTER TABLE conversations ADD COLUMN sensitive_apps uuid[] NOT NULL DEFAULT '{}';

-- Conversations that already read a sensitive tool: its calls are the ones logged without their arguments.
UPDATE conversations c
   SET sensitive_apps = s.apps
  FROM (SELECT conversation_id, array_agg(DISTINCT app_id) AS apps
          FROM app_calls
         WHERE args IS NULL AND outcome IN ('ok', 'error') AND app_id IS NOT NULL AND conversation_id IS NOT NULL AND source = 'assistant'
         GROUP BY conversation_id) s
 WHERE c.id = s.conversation_id AND c.sensitive_at IS NOT NULL;

-- A proposed call held for the person for that reason, not because it changes anything: the card says so.
ALTER TABLE app_actions ADD COLUMN held boolean NOT NULL DEFAULT false;
`,
} satisfies Migration;
