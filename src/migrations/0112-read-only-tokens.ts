import type { Migration } from './types.js';

export default {
  version: 112,
  sql: `
-- A token, or an application's permission, that only reads: the assistant's tools that save or change anything are not
-- offered to it. Its person's role still decides what it may read.
ALTER TABLE api_tokens ADD COLUMN read_only boolean NOT NULL DEFAULT false;
ALTER TABLE oauth_grants ADD COLUMN read_only boolean NOT NULL DEFAULT false;
`,
} satisfies Migration;
