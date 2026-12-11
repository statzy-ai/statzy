import type { Migration } from './types.js';

export default {
  version: 103,
  sql: `
-- A design system's logo: the organization's mark, shown by pt-image src="logo" on every dashboard drawn with it.
-- Read by its bytes (PNG, JPEG, WebP or GIF; never SVG), as a dashboard's images are.
ALTER TABLE design_systems ADD COLUMN logo bytea, ADD COLUMN logo_mime text;
`,
} satisfies Migration;
