import type { Migration } from './types.js';

export default {
  version: 105,
  sql: `
-- The installation's key pair for web push (VAPID, RFC 8292), made the first time someone turns push on: browsers
-- take only pushes it signs. The private key is sealed with the server's key.
CREATE TABLE web_push_keys (
  id smallint PRIMARY KEY CHECK (id = 1),
  public_key text NOT NULL,
  private_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A browser (a phone, a computer) a person lets the app send notifications to, by its push service's address and
-- the keys a push to it is encrypted with (RFC 8291). The address is the browser's own: one person at a time.
CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);

-- A kind that can also come as a push (mentions, replies, alerts) may be turned off there alone.
ALTER TABLE notification_prefs ADD COLUMN push boolean NOT NULL DEFAULT true;
`,
} satisfies Migration;
