import type { Migration } from './types.js';

export default {
  version: 111,
  sql: `
-- An event of one area: its members and the team's leads read it, and the charts of the area's dashboards mark it.
-- Without an area it is the whole team's, as before. An area deleted leaves its events to the team, as its dashboards.
ALTER TABLE team_events ADD COLUMN area_id uuid REFERENCES areas(id) ON DELETE SET NULL;
CREATE INDEX team_events_area ON team_events (area_id) WHERE area_id IS NOT NULL;
`,
} satisfies Migration;
