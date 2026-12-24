import { useEffect, useState } from 'react';
import type { PluginTexts } from '../../src/shared/api/session';
import { LANGUAGES, toLanguage, type Language } from '../../src/shared/languages';
import type { MessageKey } from './locales/en';
import type { TextPart } from './locales/parts';
import { showToast } from './toast';

/**
 * Interface text. English is the reference: it says which texts there are.
 * Errors from the server come in English with a code, and are shown in the
 * interface language when a translation exists.
 *
 * The texts of each language, English too, are files of their own, one for
 * each part of the app (locales/parts.ts), loaded once, when they are needed:
 * the ones of every page before the first paint, a page's own with the page
 * (withTexts), and all those already needed before a switch to another
 * language. A page in Spanish never downloads the English text: a text
 * Spanish does not have yet is put in its file, in English, when the app is
 * built (vite.texts.ts).
 *
 * A signed-in person's choice is kept with their account: every browser they
 * sign in from follows it, and so do the emails they get.
 */

export type { MessageKey };

/** Languages of the interface, each named in its own language: the platform's (src/shared/languages). */
export { LANGUAGES, toLanguage, type Language };
export type { PluginTexts };

export type { TextPart };

interface Catalog {
  /** The parts loaded so far. */
  parts: Set<TextPart>;
  /** Their texts, together. */
  messages: Record<string, string>;
  /** Server errors by code; English needs none (the server writes in English). */
  errors: Record<string, string>;
}

const catalogs: Partial<Record<Language, Catalog>> = {};
/** The parts the pages opened so far need: a language is loaded once it has them all. */
const needed = new Set<TextPart>(['start']);
const loading = new Map<string, Promise<void>>();
const STORAGE_KEY = 'language';
/** A pick made in this browser that could not be kept with the account yet: it stays here, and is kept when it can be. */
const UNSAVED_KEY = 'language-unsaved';
const CHANGE_EVENT = 'app-language';

let current: Language = 'en';

/** Loads a part of a language's texts, once; a failed load can be tried again. */
function loadPart(language: Language, part: TextPart): Promise<void> {
  const file = `${language}/${part}`;
  let pending = loading.get(file);
  if (!pending) {
    const read: Promise<{ texts: Record<string, string> }> =
      language === 'en' && part === 'errors' ? Promise.resolve({ texts: {} }) : (import(`./locales/${language}/${part}.ts`) as Promise<{ texts: Record<string, string> }>);
    pending = read.then(
      ({ texts }) => {
        const catalog = (catalogs[language] ??= { parts: new Set(), messages: {}, errors: {} });
        Object.assign(part === 'errors' ? catalog.errors : catalog.messages, texts);
        catalog.parts.add(part);
      },
      (err: unknown) => {
        loading.delete(file);
        throw err;
      },
    );
    loading.set(file, pending);
  }
  return pending;
}

const missing = (language: Language) => [...needed].filter((part) => !catalogs[language]?.parts.has(part));

/** Loads the texts of a language that the pages opened so far need, and those of `ahead`: a page about to open. */
export async function loadLanguage(language: Language, ahead: readonly TextPart[] = []): Promise<void> {
  await Promise.all(ahead.map((part) => loadPart(language, part)));
  // A page may open, with a part of its own, while the others load.
  for (let parts = missing(language); parts.length; parts = missing(language)) await Promise.all(parts.map((part) => loadPart(language, part)));
}

/** Says that this window shows these parts, before its language is known: the first load brings them. */
export function wantTexts(...parts: TextPart[]) {
  for (const part of parts) needed.add(part);
}

/** Loads these parts in the interface language, and from now on in any it changes to. */
export async function needTexts(...parts: TextPart[]): Promise<void> {
  wantTexts(...parts);
  // The language may change while they load: they are needed in that one.
  while (missing(current).length) await loadLanguage(current);
}

/** A page's file, loaded with the texts it shows. */
export interface PageFile<Page> {
  (): Promise<Page>;
  /** The file alone, to load it before the language is known. */
  file: () => Promise<Page>;
  parts: readonly TextPart[];
}

/** A page (or a part of one) in a file of its own, with the parts of the texts it shows beyond those of every page. */
export function withTexts<Page>(file: () => Promise<Page>, ...parts: TextPart[]): PageFile<Page> {
  return Object.assign(() => Promise.all([file(), needTexts(...parts)]).then(([page]) => page), { file, parts });
}

/** The language this person picked in this browser, if any. */
export function savedLanguage(): Language | null {
  try {
    return toLanguage(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

/** The language this browser kept from an earlier visit (picked here, or followed from the account), if any. */
export function keptLanguage(): Language | null {
  return unsavedPick() ?? savedLanguage();
}

function unsavedPick(): Language | null {
  try {
    return toLanguage(localStorage.getItem(UNSAVED_KEY));
  } catch {
    return null;
  }
}

function markUnsaved(language: Language | null) {
  try {
    if (language) localStorage.setItem(UNSAVED_KEY, language);
    else localStorage.removeItem(UNSAVED_KEY);
  } catch {
    // Private browsing: nothing is kept between visits anyway.
  }
}

/** The language a page embedded in another site was asked for (/embed/…?lang=es): it wins over this browser's and the account's. */
export function askedLanguage(): Language | null {
  return location.pathname.startsWith('/embed/') ? toLanguage(new URLSearchParams(location.search).get('lang')) : null;
}

/**
 * The interface language: a pick made in this browser that its account does
 * not have yet (keeping it failed); else the one the signed-in person keeps
 * with their account; else the one picked in this browser; else the
 * installation's language, when it sets one (LOCALE); else the browser's;
 * else English.
 */
export function chooseLanguage(installationLocale?: string | null, accountLanguage?: string | null): Language {
  return (
    unsavedPick() ??
    toLanguage(accountLanguage) ??
    savedLanguage() ??
    toLanguage(installationLocale) ??
    (navigator.languages ?? []).map(toLanguage).find((l): l is Language => l !== null) ??
    toLanguage(navigator.language) ??
    'en'
  );
}

/** Sets the language of the interface; its texts must be loaded already (loadLanguage), else English shows. */
export function setLanguage(language: Language) {
  current = language;
  document.documentElement.lang = language;
}

export function currentLanguage(): Language {
  return current;
}

/** How the interface language usually writes numbers, where nothing closer (a team's locale) is known. */
const USUAL_LOCALE: Record<Language, string> = { en: 'en-US', es: 'es-ES', pt: 'pt-BR', fr: 'fr-FR' };
export function usualLocale(): string {
  return USUAL_LOCALE[current];
}


/** A plugin's text in the interface language when the plugin gives one, else its own (English). */
export function localized<K extends string>(item: { [P in K]?: string } & { texts?: PluginTexts<string> | undefined }, key: K): string {
  return item.texts?.[current]?.[key] ?? item[key] ?? '';
}

/** Keeps a signed-in person's choice with their account; null while nobody is signed in. */
let keepChoice: ((language: Language) => Promise<unknown>) | null = null;

/**
 * Tells the language picker where to keep the choice of the person signed in (null: only in this browser). When the
 * session ends, a pick that could not be kept is let go: it was that person's, not the next one's.
 */
export function keepLanguageWith(keep: ((language: Language) => Promise<unknown>) | null) {
  keepChoice = keep;
  if (!keep) markUnsaved(null);
}

/**
 * Changes the language the person picked, and keeps it with their account
 * when they are signed in. If its text cannot be loaded (offline), the
 * language stays as it was, nothing is kept, and the person is told. If it
 * cannot be kept with the account, the person is told too: this browser keeps
 * the pick (the account's language does not take it back at the next visit)
 * and keeps it with the account when it next can (followAccount).
 */
export async function pickLanguage(language: Language): Promise<void> {
  if (!(await applyLanguage(language))) {
    showToast({ tone: 'warn', text: t('lang.notLoaded', { language: LANGUAGES[language] }) });
    return;
  }
  const keep = keepChoice;
  if (!keep) return;
  try {
    await keep(language);
    markUnsaved(null);
  } catch {
    markUnsaved(language);
    showToast({ tone: 'warn', text: t('lang.notKept') });
  }
}

/**
 * The language a signed-in person keeps with their account, followed here (signing in, or changed in another
 * browser): this browser remembers it too, so its pages before signing in follow it. A pick made here that could
 * not be kept with the account wins instead, and is kept with it now.
 */
export function followAccount(accountLanguage: Language | null) {
  const pending = unsavedPick();
  if (pending) {
    if (pending === accountLanguage) markUnsaved(null);
    else void keepChoice?.(pending).then(() => markUnsaved(null), () => undefined);
    return;
  }
  if (accountLanguage && (accountLanguage !== current || savedLanguage() !== accountLanguage)) void applyLanguage(accountLanguage);
}

/**
 * Changes the language once its text is loaded, remembers it in this browser
 * and tells the app to draw again: the person's pick, or the one their account
 * keeps. False when the text could not be loaded.
 */
export async function applyLanguage(language: Language): Promise<boolean> {
  try {
    await loadLanguage(language);
  } catch {
    return false;
  }
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Private browsing: the choice lasts until the page closes.
  }
  setLanguage(language);
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return true;
}

export function onLanguageChange(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback);
  return () => window.removeEventListener(CHANGE_EVENT, callback);
}

/** The person's language, followed as it changes: a component kept from drawing again (memo) draws again in the new one. */
export function useLanguage(): Language {
  const [language, setLanguageState] = useState(currentLanguage);
  useEffect(() => onLanguageChange(() => setLanguageState(currentLanguage())), []);
  return language;
}

/** Loads the texts of the server's errors when there is one to show, and draws again once they are here: until then it shows in English. */
export function useErrorTexts(shows: boolean) {
  const [, arrived] = useState(false);
  useEffect(() => {
    if (!shows) return;
    let live = true;
    needTexts('errors').then(
      () => live && arrived(true),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [shows]);
}

function fill(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? `{${name}}`));
}

/** Own keys only: a key built from data ("role." + something) must never reach Object.prototype. */
const lookup = (catalog: Record<string, string>, key: string): string | undefined => (Object.hasOwn(catalog, key) ? catalog[key] : undefined);

/** Whether the interface has a message for a key built from data (an action, a status), among the parts loaded. */
export function hasMessage(key: string): key is MessageKey {
  const messages = catalogs[current]?.messages ?? catalogs.en?.messages;
  return messages !== undefined && lookup(messages, key) !== undefined;
}

/** A message in the interface language; the English one if that language lacks it and English is loaded, else the key itself. */
export function t(key: MessageKey, vars: Record<string, string | number> = {}): string {
  const messages = catalogs[current]?.messages;
  const english = catalogs.en?.messages;
  return fill((messages && lookup(messages, key)) ?? (english && lookup(english, key)) ?? String(key), vars);
}

/** One set of plural rules per language, made the first time it is needed. */
const pluralRules = new Map<string, Intl.PluralRules>();

/** The singular or the plural message for a count, by the language's rules; {n} is the count. */
export function plural(n: number, one: MessageKey, other: MessageKey, vars: Record<string, string | number> = {}): string {
  let rules = pluralRules.get(current);
  if (!rules) pluralRules.set(current, (rules = new Intl.PluralRules(current)));
  return t(rules.select(n) === 'one' ? one : other, { n, ...vars });
}

/** Names for a question or a note: all of a few ("Ana, Luis and Marta"), or the first ones and how many more. */
export function someNames(names: string[]): string {
  if (names.length <= 5) return new Intl.ListFormat(current, { type: 'conjunction' }).format(names);
  return t('list.more', { list: names.slice(0, 4).join(', '), n: names.length - 4 });
}

/** How long a dataset's results are kept, in words: null is the platform's default. */
export function keptFor(seconds: number | null): string {
  if (seconds === null) return t('team.datasets.keep.default');
  if (seconds === 0) return t('team.datasets.keep.none');
  if (seconds < 60) return plural(seconds, 'team.datasets.keep.seconds.one', 'team.datasets.keep.seconds.other');
  if (seconds < 3600) return plural(seconds / 60, 'team.datasets.keep.minutes.one', 'team.datasets.keep.minutes.other');
  if (seconds < 86400) return plural(seconds / 3600, 'team.datasets.keep.hours.one', 'team.datasets.keep.hours.other');
  return plural(seconds / 86400, 'team.datasets.keep.days.one', 'team.datasets.keep.days.other');
}

/**
 * A server error in the interface language, when there is a translation for its code and the errors' part is loaded:
 * a failed call waits for it (api/client.ts), and what shows an error kept with something asks for it (useErrorTexts).
 */
export function translateError(message: string, code?: string, params?: Record<string, unknown>): string {
  const catalog = catalogs[current]?.errors;
  const template = code && catalog ? lookup(catalog, code) : undefined;
  return template ? fill(template, params ?? {}) : message;
}

export function relativeTime(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return t('time.justNow');
  if (minutes < 60) return t('time.minutes', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('time.hours', { n: hours });
  return t('time.days', { n: Math.round(hours / 24) });
}
