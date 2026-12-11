import type { Migration } from './types.js';

export default {
  version: 113,
  sql: `
-- A service account: a member of one team that is not a person (a nightly job, a spreadsheet, an agent), with a role
-- and tokens of its own, made by a lead. It never signs in, and lists of people leave it out.
ALTER TABLE users ADD COLUMN kind text NOT NULL DEFAULT 'person' CHECK (kind IN ('person', 'service'));
CREATE INDEX users_service ON users (kind) WHERE kind = 'service';
`,
} satisfies Migration;
