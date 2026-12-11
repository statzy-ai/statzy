import type { Migration } from './types.js';

export default {
  version: 114,
  sql: `
-- Whose access scheduled work reads with, when a lead handed it over: themselves, or one of the team's service
-- accounts. NULL: its author, as before. It stops when that member leaves, not when its author does.
ALTER TABLE dashboard_schedules ADD COLUMN run_as uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE analysis_schedules ADD COLUMN run_as uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE dataset_extracts ADD COLUMN run_as uuid REFERENCES users(id) ON DELETE SET NULL;
`,
} satisfies Migration;
