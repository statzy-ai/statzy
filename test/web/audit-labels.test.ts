import { describe, expect, it } from 'vitest';
import { en } from '../../web/src/locales/en';
import { recordedActions } from '../support/audit-actions';

/**
 * The activity log's actions and their names in the web app: an action the server records without one shows its
 * code (extract.create) to whoever reads the log, in any language.
 */

describe('the activity log’s labels', () => {
  it('name every action the server records', () => {
    const actions = [...recordedActions()];
    expect(actions.length).toBeGreaterThan(100);
    // In English: another language has the same texts, or shows it until it does (vite.texts.ts).
    expect(actions.filter(([a]) => !(`audit.action.${a}` in en)).map(([a, where]) => `${a} (${where})`)).toEqual([]);
  });
});
