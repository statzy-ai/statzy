import type { Migration } from './types.js';

export default {
  version: 122,
  sql: `
-- The keys of the links to stop a delivery or an investigation's answers are found by their hash, so whoever
-- reads the database cannot stop anybody's mail. The key itself goes into every email: the platform seals it
-- with the installation's key when it starts (src/schedules/stop-keys.ts), and links already sent still work.
ALTER TABLE dashboard_schedule_recipients ADD COLUMN token_hash text;
UPDATE dashboard_schedule_recipients SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex');
ALTER TABLE dashboard_schedule_recipients ALTER COLUMN token_hash SET NOT NULL;
CREATE UNIQUE INDEX dashboard_schedule_recipients_token_hash ON dashboard_schedule_recipients (token_hash);
DROP INDEX dashboard_schedule_recipients_token;

ALTER TABLE dashboard_schedule_guests ADD COLUMN token_hash text;
UPDATE dashboard_schedule_guests SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex');
ALTER TABLE dashboard_schedule_guests ALTER COLUMN token_hash SET NOT NULL;
CREATE UNIQUE INDEX dashboard_schedule_guests_token_hash ON dashboard_schedule_guests (token_hash);
ALTER TABLE dashboard_schedule_guests DROP CONSTRAINT dashboard_schedule_guests_token_key;

ALTER TABLE analysis_schedule_recipients ADD COLUMN token_hash text;
UPDATE analysis_schedule_recipients SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex');
ALTER TABLE analysis_schedule_recipients ALTER COLUMN token_hash SET NOT NULL;
CREATE UNIQUE INDEX analysis_schedule_recipients_token_hash ON analysis_schedule_recipients (token_hash);
ALTER TABLE analysis_schedule_recipients DROP CONSTRAINT analysis_schedule_recipients_token_key;
`,
} satisfies Migration;
