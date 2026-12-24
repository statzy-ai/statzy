import type { Migration } from './types.js';

export default {
  version: 123,
  sql: `
-- Deleting a dashboard, a connection or a comment's thread looks for the rows that point at it: these are the
-- tables that grow, and without an index each of those looks read all of one. The other keys with none are
-- listed, with why, in test/migrations.test.ts.
CREATE INDEX conversations_dashboard ON conversations (dashboard_id);
CREATE INDEX conversation_changes_dashboard ON conversation_changes (dashboard_id);
CREATE INDEX dashboard_comments_thread ON dashboard_comments (thread_id);
CREATE INDEX datasets_connection ON datasets (connection_id);
CREATE INDEX dataset_versions_connection ON dataset_versions (connection_id);
-- Read on every request someone signed in makes (src/sessions.ts).
CREATE INDEX organization_admins_user ON organization_admins (user_id);

-- The only table with no key: a tool that copies changes from one database to another needs one to say which row.
ALTER TABLE schedule_checks ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY;
`,
} satisfies Migration;
