import type { Migration } from './types.js';

export default {
  version: 120,
  sql: `
-- The model that wrote an answer, when it was not the one asked for: Claude's API hands a request its model declines
-- to a fallback model. Spending by model counts the call under the model that served it.
ALTER TABLE ai_usage ADD COLUMN served_model text CHECK (served_model IS NULL OR length(served_model) <= 200);
`,
} satisfies Migration;
