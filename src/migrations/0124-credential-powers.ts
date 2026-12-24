import type { Migration } from './types.js';

export default {
  version: 124,
  sql: `
-- What a connection's database user may do besides reading, as its server said when it was last asked: a user that
-- can do more than read is told to the team's leads until it no longer can. Null: not asked, or the server cannot tell.
ALTER TABLE connections ADD COLUMN credential_powers text[];
ALTER TABLE connections ADD COLUMN credential_checked_at timestamptz;
ALTER TABLE connection_access ADD COLUMN credential_powers text[];
`,
} satisfies Migration;
