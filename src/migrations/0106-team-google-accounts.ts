import type { Migration } from './types.js';

export default {
  version: 106,
  sql: `
-- A team's Google service account, set by a team lead, for importing Google sheets shared with no one but it. The key
-- (Google's JSON file) is sealed with the server's key; the web app sees only the account's email.
CREATE TABLE team_google_accounts (
  team_id uuid PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  client_email text NOT NULL,
  key text NOT NULL,
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX team_google_accounts_set_by ON team_google_accounts (set_by) WHERE set_by IS NOT NULL;
`,
} satisfies Migration;
