import type { Migration } from './types.js';

export default {
  version: 125,
  sql: `
-- A person who was erased (src/erase.ts): what they made keeps an author, and nothing says who it was. Nobody signs
-- in as one, and no list of people shows them.
ALTER TABLE users DROP CONSTRAINT users_kind_check;
ALTER TABLE users ADD CONSTRAINT users_kind_check CHECK (kind IN ('person', 'service', 'erased'));
`,
} satisfies Migration;
