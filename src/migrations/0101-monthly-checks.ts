import type { Migration } from './types.js';

export default {
  version: 101,
  sql: `
-- A team's verified answers asked again on the first of each month, as the person who turned it on (a lead or an
-- admin who is in the team), with the model the team's analyses use then. At most one per team.
CREATE TABLE eval_monthly (
  team_id uuid PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turned_on_at timestamptz NOT NULL DEFAULT now(),
  -- When it last started a run: a month is due when one began since.
  last_run_at timestamptz
);
-- Why an evaluation ran: to try a model, after the team's guides changed, or the monthly check.
ALTER TABLE eval_runs DROP CONSTRAINT eval_runs_reason_check;
ALTER TABLE eval_runs ADD CONSTRAINT eval_runs_reason_check CHECK (reason IN ('model', 'guide', 'monthly'));
`,
} satisfies Migration;
