import type { Migration } from './types.js';

export default {
  version: 108,
  sql: `
-- What happens in the team that a channel hears of on its own (channel-events.ts), besides the deliveries and alerts
-- that pick it: a dashboard published, a comment, a dataset late… Empty: none.
ALTER TABLE team_channels ADD COLUMN events text[] NOT NULL DEFAULT '{}';
`,
} satisfies Migration;
