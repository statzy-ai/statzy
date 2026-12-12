import type { Migration } from './types.js';

export default {
  version: 118,
  sql: `
-- The networks an organization's people may sign in from, as CIDR ranges
-- ("203.0.113.0/24", "2001:db8::/32"). Empty: from anywhere.
ALTER TABLE organizations ADD COLUMN allowed_networks text[] NOT NULL DEFAULT '{}';
`,
} satisfies Migration;
