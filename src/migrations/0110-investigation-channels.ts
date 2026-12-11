import type { Migration } from './types.js';

export default {
  version: 109,
  sql: `
-- The team's channels a scheduled question's answer is posted to, besides the people it is emailed to.
CREATE TABLE analysis_schedule_channels (
  schedule_id uuid NOT NULL REFERENCES analysis_schedules(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES team_channels(id) ON DELETE CASCADE,
  PRIMARY KEY (schedule_id, channel_id)
);
`,
} satisfies Migration;
