import type { Migration } from './types.js';

export default {
  version: 102,
  sql: `
-- When an alert last had the assistant explain why it fired: at most once a day per alert, since each explanation is
-- an analysis paid from the team's budget with nobody there.
ALTER TABLE dashboard_schedules ADD COLUMN explained_at timestamptz;
`,
} satisfies Migration;
