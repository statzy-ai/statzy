import type { Migration } from './types.js';

export default {
  version: 116,
  sql: `
-- Helpers for side questions: the assistant may hand a question to a helper
-- that explores on its own, with read-only tools and its own context, and
-- reports back. An organization turns it on; the helper's model is a task of
-- its own, set at first to the model of analysis questions.
ALTER TABLE ai_model_roles DROP CONSTRAINT IF EXISTS ai_model_roles_role_check;
ALTER TABLE ai_model_roles ADD CONSTRAINT ai_model_roles_role_check CHECK (role IN ('build', 'plan', 'analysis', 'scheduled', 'vision', 'explore'));
INSERT INTO ai_model_roles (organization_id, role, model_id)
  SELECT organization_id, 'explore', model_id FROM ai_model_roles WHERE role = 'analysis'
  ON CONFLICT (organization_id, role) DO NOTHING;

ALTER TABLE organization_ai ADD COLUMN delegation boolean NOT NULL DEFAULT false;

-- An evaluation run with helpers, or without, whatever the organization set: to compare the two.
ALTER TABLE eval_runs ADD COLUMN delegation boolean NOT NULL DEFAULT false;

-- Each time the assistant handed a question to a helper: what it asked, the
-- model that explored, how it ended, what it spent, the tools it used and the
-- evidence it kept in the conversation.
CREATE TABLE conversation_delegations (
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  turn integer NOT NULL,
  tool_use_id text NOT NULL,
  task text NOT NULL,
  model text NOT NULL,
  -- done, max_steps, budget, stopped or error.
  outcome text NOT NULL,
  steps integer NOT NULL,
  usd double precision NOT NULL,
  seconds double precision NOT NULL,
  tools jsonb NOT NULL DEFAULT '{}',
  evidence jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, turn, tool_use_id)
);
`,
} satisfies Migration;
