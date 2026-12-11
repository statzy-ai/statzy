import type { Migration } from './types.js';

export default {
  version: 109,
  sql: `
-- A failed extract keeps its message in English and, as a failed file refresh does, its code and values, which the
-- web app words in the reader's language.
ALTER TABLE dataset_extracts
  ADD COLUMN last_error_code text,
  ADD COLUMN last_error_params jsonb;
`,
} satisfies Migration;
