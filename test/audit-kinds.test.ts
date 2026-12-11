import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_KINDS, auditKindsOf } from '../src/shared/audit-kinds.js';

/**
 * The activity log's kinds, as a reader picks them: every action the server records is under one kind, and one
 * only, so narrowing the log to a kind never hides an action or shows it twice.
 */

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
  });
}

/** The actions the server's code records: by its routes (audited), and by the calls that write to the log. */
function recordedActions(): Map<string, string> {
  const root = join(__dirname, '../src');
  const found = new Map<string, string>();
  const name = String.raw`([a-z_]+(?:\.[a-z_]+)+)`;
  for (const file of files(root)) {
    if (file.includes(`${join('src', 'shared')}`)) continue;
    const where = relative(root, file);
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const patterns = [
        new RegExp(String.raw`audited\('${name}'`, 'g'),
        new RegExp(String.raw`\baction: '${name}'`, 'g'),
        new RegExp(String.raw`\baudit: '${name}'`, 'g'),
        new RegExp(String.raw`\baction: [^,\n]*\? '${name}' : '${name}'`, 'g'),
        // One without a dot, written to the log by hand.
        ...(/\baudit(Person)?\(/.test(line) ? [/\baction: '([a-z_]+)'/g] : []),
      ];
      for (const p of patterns) for (const m of line.matchAll(p)) for (const a of m.slice(1)) if (a) found.set(a, where);
    }
  }
  return found;
}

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
