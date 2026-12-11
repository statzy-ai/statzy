import type { Migration } from './types.js';

export default {
  version: 104,
  sql: `
-- An embedding link may tell the site that shows it what the viewer clicked
-- (the point of a chart, the cell of a table, with its row), so the site can
-- act on it: off unless the link's creator turns it on.
ALTER TABLE share_links ADD COLUMN embed_clicks boolean NOT NULL DEFAULT false;
`,
} satisfies Migration;
