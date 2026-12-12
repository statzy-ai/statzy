import type { Migration } from './types.js';

export default {
  version: 117,
  sql: `
-- Passkeys as a second step of signing in, next to the authenticator app: each
-- one's public key (SubjectPublicKeyInfo), its algorithm and the counter its
-- authenticator signs with, so a copied one shows.
CREATE TABLE user_passkeys (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id bytea NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  algorithm integer NOT NULL,
  counter bigint NOT NULL DEFAULT 0,
  transports text[] NOT NULL DEFAULT '{}',
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX user_passkeys_user ON user_passkeys (user_id);

-- The challenge a signed-in person's browser signs: to add a passkey, or to
-- confirm it is them with one. One of each at a time, for a few minutes.
CREATE TABLE passkey_challenges (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('register', 'confirm')),
  challenge text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, purpose)
);

-- A sign-in halfway keeps the challenge of its passkey, like its pending secret.
ALTER TABLE sign_in_tickets ADD COLUMN passkey_challenge text;
`,
} satisfies Migration;
