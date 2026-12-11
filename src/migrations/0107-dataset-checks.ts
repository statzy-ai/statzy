import type { Migration } from './types.js';

export default {
  version: 107,
  sql: `
-- What a dataset's rows must hold (dataset-checks.ts): up to ten rules on its whole result, checked once a day as
-- whoever set them, and when asked. checks: { set_by, rules: [{ kind, column?, min?, max? }] }; left out, never checked.
ALTER TABLE datasets ADD COLUMN checks jsonb;

-- What the last check found: one result per rule, in their order.
CREATE TABLE dataset_check_results (
  dataset_id uuid PRIMARY KEY REFERENCES datasets(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('ok', 'failed', 'error', 'billed', 'checking')),
  results jsonb NOT NULL DEFAULT '[]',
  detail text
);
`,
} satisfies Migration;
