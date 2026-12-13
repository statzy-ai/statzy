import type { Migration } from './types.js';

export default {
  version: 119,
  sql: `
-- Two indexes that only repeated the first columns of a unique constraint: writes paid for them, reads never used them.
DROP INDEX IF EXISTS team_components_team;
DROP INDEX IF EXISTS dashboard_views_dashboard;

-- The assistant's dashboard changes had no key: one now, so a row can be named and replicated.
ALTER TABLE conversation_changes ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY;

-- Closed sets of values, checked like their siblings so a typo in the code is refused instead of stored.
-- NOT VALID: rows already written are left as they are; every new or changed row is checked.
-- (ai_providers.server and conversation_turns.outcome stay open: their sets grow with the code.)
ALTER TABLE agent_jobs ADD CONSTRAINT agent_jobs_state CHECK (state IN ('queued', 'running', 'done', 'cancelled')) NOT VALID;
ALTER TABLE organization_sso ADD CONSTRAINT organization_sso_protocol CHECK (protocol IN ('oidc', 'saml')) NOT VALID;
ALTER TABLE team_members ADD CONSTRAINT team_members_managed_by CHECK (managed_by IS NULL OR managed_by = 'sso') NOT VALID;
`,
} satisfies Migration;
