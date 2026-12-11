import { describe, expect, it } from 'vitest';
import { AUDIT_KINDS, auditKindsOf } from '../src/shared/audit-kinds.js';
import { recordedActions } from './support/audit-actions.js';

/**
 * The activity log's kinds, as a reader picks them: every action the server records is under one kind, and one
 * only, so narrowing the log to a kind never hides an action or shows it twice.
 */

describe('the activity log’s kinds', () => {
  it('hold every action the server records, each under one kind', () => {
    const actions = recordedActions();
    // The reading found the server's actions: a sample of each way they are written.
    for (const a of ['member.role', 'org.sso', 'ai.question', 'data.add', 'setup', 'person.reset_link', 'comment.delete']) expect(actions.has(a)).toBe(true);
    const wrong = [...actions].map(([action, where]) => ({ action, where, kinds: auditKindsOf(action) })).filter((a) => a.kinds.length !== 1);
    expect(wrong).toEqual([]);
  });

  it('put the organization’s sign-in settings under security', () => {
    for (const a of ['org.sso', 'org.sso_removed', 'org.scim_token', 'org.two_factor', 'org.sessions']) expect(auditKindsOf(a)).toEqual(['security']);
    for (const a of ['org.retention', 'org.audit_sink', 'plugin.install']) expect(auditKindsOf(a)).toEqual(['organization']);
  });

  it('fit what the server reads of a filter: 20 names and 400 characters', () => {
    for (const list of Object.values(AUDIT_KINDS)) {
      expect(list.length).toBeLessThanOrEqual(20);
      expect(list.join(',').length).toBeLessThanOrEqual(400);
    }
  });
});
