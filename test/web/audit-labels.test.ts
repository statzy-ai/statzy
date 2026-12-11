import { describe, expect, it } from 'vitest';
import { en } from '../../web/src/locales/en';
import { es } from '../../web/src/locales/es';
import { fr } from '../../web/src/locales/fr';
import { pt } from '../../web/src/locales/pt';
import { recordedActions } from '../support/audit-actions';

/**
 * The activity log's actions and their names in the web app: an action the server records without one shows its
 * code (extract.create) to whoever reads the log, in any language.
 */

describe('the activity log’s labels', () => {
  it('name every action the server records, in every language', () => {
    const actions = [...recordedActions()];
    expect(actions.length).toBeGreaterThan(100);
    for (const [lang, catalog] of [
      ['en', en],
      ['es', es],
      ['fr', fr],
      ['pt', pt],
    ] as const) {
      const missing = actions.filter(([a]) => !(`audit.action.${a}` in catalog)).map(([a, where]) => `${lang}: ${a} (${where})`);
      expect(missing).toEqual([]);
    }
  });
});
