import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../web/src/locales/en';
import { errorsEs, es } from '../../web/src/locales/es';
import { errorsFr, fr } from '../../web/src/locales/fr';
import { errorsPt, pt } from '../../web/src/locales/pt';
import { PARTS } from '../../web/src/locales/parts';

/*
 * Interface text: each language, English too, is loaded when chosen, by the
 * parts the pages need (which page needs which: texts-by-page.test.ts); server
 * errors come in English with a code and values, and are shown in the
 * interface language when there is a translation.
 */

type I18n = typeof import('../../web/src/i18n');
let i18n: I18n;

beforeEach(async () => {
  // A fresh module each time: which languages are loaded, and the one on screen, start over.
  vi.resetModules();
  i18n = await import('../../web/src/i18n');
  // As a page in English starts (main.tsx), here one that shows every text.
  i18n.wantTexts(...PARTS, 'errors');
  await i18n.loadLanguage('en');
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('../../web/src/locales/es/start');
  vi.restoreAllMocks();
});

describe('catalogs', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  const catalogs = { es, pt, fr };
  const errors = { es: errorsEs, pt: errorsPt, fr: errorsFr };

  it('exist for every language of the platform', () => {
    expect(Object.keys(i18n.LANGUAGES)).toEqual(['en', ...Object.keys(catalogs)]);
  });

  // A text a language does not have yet is shown in English (vite.texts.ts), and `pnpm run texts` lists it.
  it.each(Object.entries(catalogs))('have only texts English has, in its order (%s)', (_, catalog) => {
    expect(Object.keys(catalog)).toEqual(Object.keys(en).filter((key) => Object.hasOwn(catalog, key)));
  });

  // In one order, so the catalogs read side by side and merge cleanly: for the server's errors, the Spanish one's.
  it.each(Object.entries(errors))('keep the server errors in one order (%s)', (_, catalog) => {
    const both = (a: object, b: object) => Object.keys(a).filter((code) => Object.hasOwn(b, code));
    expect(both(catalog, errorsEs)).toEqual(both(errorsEs, catalog));
  });

  it.each(Object.entries(catalogs))('fill the same values in every language (%s)', (_, catalog) => {
    const differ = Object.entries(catalog).filter(([key, text]) => placeholders(en[key as keyof typeof en]).join() !== placeholders(text).join());
    expect(differ).toEqual([]);
  });

  it.each([
    ['fr', fr],
    ['pt', pt],
  ] as const)('write the count in the singular too in %s, whose singular covers 0 and 1.5', async (language, catalog) => {
    // Said only for exactly one: chosen by the count itself, not by the language's rules.
    const exactlyOne = ['page.files.summary.one', 'ext.every.hours.one'];
    const singular = Object.keys(catalog).filter((k) => (k.endsWith('.one') || k === 'ctrl.change') && !exactlyOne.includes(k));
    expect(singular.filter((k) => !catalog[k as keyof typeof catalog]!.includes('{n}'))).toEqual([]);
    await i18n.loadLanguage(language);
    i18n.setLanguage(language);
    expect(i18n.plural(0, 'usage.archived.one', 'usage.archived.other')).toContain('0');
  });

  it.each(Object.entries(errors))('fill the same values in the server errors (%s)', (_, catalog) => {
    const differ = Object.keys(errorsEs).filter((code) => Object.hasOwn(catalog, code) && placeholders(errorsEs[code]!).join() !== placeholders(catalog[code]!).join());
    expect(differ).toEqual([]);
  });
});

describe('the parts of the texts', () => {
  beforeEach(async () => {
    vi.resetModules();
    i18n = await import('../../web/src/i18n');
  });

  it('come with the page that shows them, in the language of the interface', async () => {
    await i18n.loadLanguage('es');
    i18n.setLanguage('es');
    expect(i18n.t('app.error')).toBe(es['app.error']);
    expect(i18n.hasMessage('chat.close')).toBe(false);
    const page = i18n.withTexts(() => Promise.resolve({ Page: 'chat' }), 'chat');
    // The file alone brings no texts.
    await page.file();
    expect(i18n.hasMessage('chat.close')).toBe(false);
    expect(await page()).toEqual({ Page: 'chat' });
    expect(i18n.t('chat.close')).toBe(es['chat.close']);
    // The next language comes with every part shown so far.
    await i18n.applyLanguage('fr');
    expect(i18n.t('chat.close')).toBe(fr['chat.close']);
    expect(i18n.hasMessage('files.intro')).toBe(false);
  });

  it('come in the language it changed to while they loaded', async () => {
    await i18n.loadLanguage('es');
    i18n.setLanguage('es');
    const opening = i18n.needTexts('chat');
    await i18n.applyLanguage('fr');
    await opening;
    expect(i18n.t('chat.close')).toBe(fr['chat.close']);
  });

  it('can be loaded ahead of their page', async () => {
    await i18n.loadLanguage('pt', ['chat']);
    i18n.setLanguage('pt');
    expect(i18n.t('chat.close')).toBe(pt['chat.close']);
  });

  it('of the errors are none in English, and come in another language once asked for', async () => {
    await i18n.loadLanguage('en');
    await i18n.needTexts('errors');
    expect(i18n.translateError('Not saved.', 'dashboard.stale')).toBe('Not saved.');
    await i18n.applyLanguage('es');
    expect(i18n.translateError('Area exists', 'area.exists', { p1: 'a', p2: 'b' })).toBe('Ya existe el área «a» en «b».');
  });
});

describe('t and plural', () => {
  it('fill values into English text, and fall back to the key', () => {
    expect(i18n.t('time.minutes', { n: 5 })).toBe('5 min ago');
    expect(i18n.t('dash.frameError')).toBe('This page could not be drawn: {message}');
    expect(i18n.t('no.such.key' as never)).toBe('no.such.key');
    // A key built from data never reaches what objects inherit.
    expect(i18n.t('constructor' as never)).toBe('constructor');
  });

  it('show English until a chosen language is loaded', async () => {
    i18n.setLanguage('es');
    expect(i18n.currentLanguage()).toBe('es');
    expect(document.documentElement.lang).toBe('es');
    expect(i18n.t('app.error')).toBe(en['app.error']);
    await i18n.loadLanguage('es');
    expect(i18n.t('app.error')).toBe(es['app.error']);
  });

  it('draw a page in another language without loading English', async () => {
    vi.resetModules();
    vi.doMock('../../web/src/locales/en/start', () => {
      throw new Error('English was loaded');
    });
    try {
      const alone = await import('../../web/src/i18n');
      // Nothing loaded yet: the key itself, never an error.
      expect(alone.t('app.error')).toBe('app.error');
      expect(alone.hasMessage('app.error')).toBe(false);
      await alone.loadLanguage('es');
      alone.setLanguage('es');
      expect(alone.t('app.error')).toBe(es['app.error']);
      expect(alone.hasMessage('app.error')).toBe(true);
      expect(alone.hasMessage('constructor')).toBe(false);
      // English was not loaded before: asked now, it is (and here the stand-in refuses).
      await expect(alone.loadLanguage('en')).rejects.toThrow();
    } finally {
      vi.doUnmock('../../web/src/locales/en/start');
    }
  });

  it('show a plugin’s own text in the interface language when it gives one, else its English', () => {
    const kind = { title: 'Themes', description: 'Three looks.', texts: { es: { title: 'Temas' } } };
    i18n.setLanguage('es');
    expect([i18n.localized(kind, 'title'), i18n.localized(kind, 'description')]).toEqual(['Temas', 'Three looks.']);
    i18n.setLanguage('en');
    expect(i18n.localized(kind, 'title')).toBe('Themes');
    expect(i18n.localized({ title: 'Gauge' }, 'title')).toBe('Gauge');
  });

  it('pick the singular or the plural by the language rules', async () => {
    const [one, other] = Object.keys(en).filter((k) => k.endsWith('.one') || k.endsWith('.other')) as (keyof typeof en)[];
    expect(one).toBeDefined();
    expect(i18n.plural(1, one!, other!)).toBe(i18n.t(one!, { n: 1 }));
    expect(i18n.plural(2, one!, other!)).toBe(i18n.t(other!, { n: 2 }));
    expect(i18n.plural(0, one!, other!)).toBe(i18n.t(other!, { n: 0 }));
  });

  it('say one of a count in the singular, and keep a value written for the count', () => {
    expect(i18n.plural(1, 'page.skipped.one', 'page.skipped.other')).toBe('1 file was left out:');
    expect(i18n.plural(3, 'page.skipped.one', 'page.skipped.other')).toBe('3 files were left out:');
    expect(i18n.plural(1, 'eval.cost.one', 'eval.cost.other', { max: '$0.50' })).toBe('1 answer, up to about $0.50 from the team budget.');
    expect(i18n.plural(1200, 'auditSink.waiting.one', 'auditSink.waiting.other', { n: '1,200' })).toBe('1,200 entries waiting');
    expect(i18n.keptFor(1)).toBe('1 second (live)');
  });

  it('say how long ago something happened', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    expect(i18n.relativeTime('2026-12-04T11:59:40Z')).toBe('just now');
    expect(i18n.relativeTime('2026-12-04T11:15:00Z')).toBe('45 min ago');
    expect(i18n.relativeTime('2026-12-04T09:00:00Z')).toBe('3 h ago');
    expect(i18n.relativeTime('2026-12-01T12:00:00Z')).toBe('3 d ago');
  });
});

describe('translateError', () => {
  it('keeps the server English message in English', () => {
    expect(i18n.translateError('Not saved: the draft is at version 5.', 'dashboard.stale', { p2: 5, p3: 4 })).toBe('Not saved: the draft is at version 5.');
  });

  it('translates a known code with its values, once Spanish is loaded', async () => {
    await i18n.loadLanguage('es');
    i18n.setLanguage('es');
    expect(i18n.translateError('Not saved', 'dashboard.stale', { p2: 5, p3: 4 })).toBe(
      'No se ha guardado nada: el borrador ya va por la versión 5, no la 4. Alguien lo guardó después. Vuelve a intentarlo sobre la versión actual.',
    );
    // A value the server did not send stays visible as a gap, rather than "undefined".
    expect(i18n.translateError('Area exists', 'area.exists', { p1: 'Ventas' })).toBe('Ya existe el área «Ventas» en «{p2}».');
    expect(i18n.translateError('Something new', 'brand.new')).toBe('Something new');
    expect(i18n.translateError('No code')).toBe('No code');
    expect(i18n.translateError('Odd code', 'constructor')).toBe('Odd code');
  });
});

describe('choosing the language', () => {
  const languages = (list: string[], language = list[0] ?? '') => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(list);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
  };

  it('reads language codes, whatever their region or case', () => {
    expect(['es-CO', 'EN', 'en-us', 'fr', '', null, undefined].map((v) => i18n.toLanguage(v))).toEqual(['es', 'en', 'en', 'fr', null, null, null]);
  });

  it('takes the browser’s language when the installation sets none', () => {
    languages(['fr-FR']);
    expect(i18n.chooseLanguage(null)).toBe('fr');
    expect(i18n.chooseLanguage('es-ES')).toBe('es');
  });

  it('prefers the person choice, then the installation, then the browser, then English', () => {
    languages(['de-DE', 'es-MX']);
    expect(i18n.chooseLanguage()).toBe('es');
    expect(i18n.chooseLanguage('en-GB')).toBe('en');
    localStorage.setItem('language', 'es');
    expect(i18n.chooseLanguage('en-GB')).toBe('es');
    localStorage.clear();
    languages(['it-IT'], 'de-DE');
    expect(i18n.chooseLanguage()).toBe('en');
    languages([], 'es-AR');
    expect(i18n.chooseLanguage()).toBe('es');
  });

  it('prefers the language the signed-in person keeps with their account over everything else', () => {
    languages(['es-ES']);
    localStorage.setItem('language', 'es');
    expect(i18n.chooseLanguage('en-US', 'fr')).toBe('fr');
    expect(i18n.chooseLanguage('en-US', 'pt-BR')).toBe('pt');
    // A language the platform does not speak is no choice.
    expect(i18n.chooseLanguage('en-US', 'de')).toBe('es');
    expect(i18n.chooseLanguage('en-US', null)).toBe('es');
  });

  it('keeps the pick with the account of the person signed in, and only in the browser otherwise', async () => {
    const keep = vi.fn(() => Promise.resolve());
    i18n.keepLanguageWith(keep);
    await i18n.pickLanguage('pt');
    expect(keep).toHaveBeenCalledWith('pt');
    expect(i18n.t('app.error')).toBe(pt['app.error']);
    // A failure to keep it changes nothing on screen.
    keep.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    await i18n.pickLanguage('fr');
    expect(i18n.currentLanguage()).toBe('fr');
    i18n.keepLanguageWith(null);
    await i18n.pickLanguage('en');
    expect(keep).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('language')).toBe('en');
  });

  it('says so when a pick cannot be kept with the account, and keeps it in this browser until it is', async () => {
    const toast = await import('../../web/src/toast');
    const notes: string[] = [];
    const stop = toast.onToast((note) => void (note && notes.push(note.text)));
    languages(['en-US']);
    const keep = vi.fn((_language: string): Promise<void> => Promise.reject(new Error('offline')));
    i18n.keepLanguageWith(keep);
    await i18n.pickLanguage('fr');
    expect(i18n.currentLanguage()).toBe('fr');
    expect(notes).toEqual([i18n.t('lang.notKept')]);
    // The next visit: the account still says Spanish, the pick made here wins, and is kept with the account then.
    expect(i18n.chooseLanguage('en-US', 'es')).toBe('fr');
    keep.mockImplementation(() => Promise.resolve());
    i18n.followAccount('es');
    expect(keep).toHaveBeenLastCalledWith('fr');
    expect(i18n.currentLanguage()).toBe('fr');
    await vi.waitFor(() => expect(i18n.chooseLanguage('en-US', 'es')).toBe('es'));
    // A pick not kept is that person's: signing out lets it go.
    keep.mockImplementation(() => Promise.reject(new Error('offline')));
    await i18n.pickLanguage('pt');
    expect(i18n.chooseLanguage('en-US', 'es')).toBe('pt');
    i18n.keepLanguageWith(null);
    expect(i18n.chooseLanguage('en-US', 'es')).toBe('es');
    stop();
  });

  it('follows the account language without keeping it again', async () => {
    const keep = vi.fn(() => Promise.resolve());
    i18n.keepLanguageWith(keep);
    expect(await i18n.applyLanguage('fr')).toBe(true);
    expect(i18n.currentLanguage()).toBe('fr');
    expect(keep).not.toHaveBeenCalled();
    i18n.keepLanguageWith(null);
  });

  it('remembers a language picked, and tells the app to draw again', async () => {
    const changed = vi.fn();
    const stop = i18n.onLanguageChange(changed);
    await i18n.pickLanguage('es');
    expect(localStorage.getItem('language')).toBe('es');
    expect(i18n.currentLanguage()).toBe('es');
    expect(i18n.t('app.error')).toBe(es['app.error']);
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    await i18n.pickLanguage('en');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('still switches when this browser keeps nothing (private browsing)', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    languages(['es-ES']);
    expect(i18n.chooseLanguage()).toBe('es');
    await i18n.pickLanguage('es');
    expect(i18n.currentLanguage()).toBe('es');
  });

  it('stays in its language when the other cannot be loaded, and tries again next time', async () => {
    let fail = true;
    vi.doMock('../../web/src/locales/es/start', async (original) => {
      if (fail) throw new Error('offline');
      return original();
    });
    vi.resetModules();
    i18n = await import('../../web/src/i18n');
    const toast = await import('../../web/src/toast');
    const notes: string[] = [];
    toast.onToast((note) => void (note && notes.push(note.text)));
    await i18n.pickLanguage('es');
    expect(i18n.currentLanguage()).toBe('en');
    expect(localStorage.getItem('language')).toBeNull();
    // And the person is told.
    expect(notes).toEqual([i18n.t('lang.notLoaded', { language: i18n.LANGUAGES.es })]);
    fail = false;
    vi.resetModules();
    i18n = await import('../../web/src/i18n');
    await i18n.pickLanguage('es');
    expect(i18n.currentLanguage()).toBe('es');
  });
});
