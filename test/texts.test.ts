import { describe, expect, it } from 'vitest';
import { report, type Missing } from '../scripts/texts.js';
import { englishForMissing, readTexts, textParts, withEnglish } from '../vite.texts.js';

/** A text a language does not have yet: the built app shows it in English, and `pnpm run texts` lists it. */

describe('texts not translated yet', () => {
  const load = async (id: string) => {
    const plugin = englishForMissing();
    const watched: string[] = [];
    const said: string[] = [];
    const hook = plugin.load as (this: unknown, id: string) => Promise<string | null>;
    const code = await hook.call({ addWatchFile: (f: string) => watched.push(f), info: (m: string) => said.push(m) }, id);
    const texts = code === null ? null : ((await import(`data:text/javascript,${encodeURIComponent(code)}`)) as { texts: Record<string, string> }).texts;
    return { texts, watched, said };
  };

  it('are said in English, in their place', () => {
    const { texts, missing } = withEnglish({ 'a.save': 'Save', 'a.new': 'New here', 'a.close': 'Close' }, { 'a.save': 'Guardar', 'a.close': 'Cerrar' });
    expect(Object.entries(texts)).toEqual([['a.save', 'Guardar'], ['a.new', 'New here'], ['a.close', 'Cerrar']]);
    expect(missing).toEqual(['a.new']);
  });

  it('are in the built file of each language, in place of its source', async () => {
    const english = await readTexts('en', 'start');
    const { texts, watched } = await load('C:/statzy/web/src/locales/es/start.ts');
    expect(Object.keys(texts!)).toEqual(Object.keys(english));
    expect(texts!['login.submit']).toBe('Entrar');
    expect(watched).toEqual([expect.stringMatching(/locales[\\/]en[\\/]start\.ts$/)]);
  });

  it('leave English, the server’s errors and every other file as they are', async () => {
    for (const id of ['/app/web/src/locales/en/start.ts', '/app/web/src/locales/es/errors.ts', '/app/web/src/locales/es.ts', '/app/web/src/pages/Home.tsx']) expect((await load(id)).texts, id).toBeNull();
  });

  it('are listed by language and file, with what they say in English', () => {
    const missing: Missing[] = [
      { language: 'es', file: 'web/src/locales/es/home.ts', key: 'home.search', english: 'Search' },
      { language: 'es', file: 'web/src/locales/es/home.ts', key: 'home.none', english: 'Nothing here' },
      { language: 'fr', file: 'web/src/locales/fr/errors.ts', key: 'area.exists', english: 'said in src/admin.ts:10' },
    ];
    expect(report(missing)).toBe(
      'es: web/src/locales/es/home.ts (2)\n- `home.search`: Search\n- `home.none`: Nothing here\n\nfr: web/src/locales/fr/errors.ts (1)\n- `area.exists`: said in src/admin.ts:10',
    );
    expect(report([])).toBe('Every text is translated.');
  });

  it('are looked for in every part English has', () => {
    expect(textParts()).toEqual(expect.arrayContaining(['start', 'common', 'settings']));
  });
});
