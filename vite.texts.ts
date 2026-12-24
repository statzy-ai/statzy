import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';

/**
 * The web app's texts, as the build reads them. A text a language does not have yet does not stop anyone: the built
 * file of that language carries it in English, so a page in Spanish still loads Spanish alone. `pnpm run texts` lists
 * the missing ones (scripts/texts.ts), and a release needs them all.
 */

const LOCALES = resolve(import.meta.dirname, 'web/src/locales');

/** A part of a language's texts, read from its source as it is now. */
export async function readTexts(language: string, part: string): Promise<Record<string, string>> {
  const file = join(LOCALES, language, `${part}.ts`);
  // The time it changed is part of the address: the development server reads an edited file again.
  const source = (await import(`${pathToFileURL(file).href}?v=${Math.trunc(statSync(file).mtimeMs)}`)) as { texts: Record<string, string> };
  return source.texts;
}

/** The parts of the texts: English has them all. */
export const textParts = (): string[] => readdirSync(join(LOCALES, 'en')).map((file) => file.replace(/\.ts$/, ''));

/** A language's texts with the English one of each it does not have yet, in the English order, and which those are. */
export function withEnglish(english: Record<string, string>, translated: Record<string, string>): { texts: Record<string, string>; missing: string[] } {
  return { texts: { ...english, ...translated }, missing: Object.keys(english).filter((key) => !Object.hasOwn(translated, key)) };
}

/** Puts the English text where a language has none yet. */
export function englishForMissing(): Plugin {
  return {
    name: 'statzy:texts',
    async load(id) {
      const at = /[\\/]locales[\\/](es|pt|fr)[\\/](\w+)\.ts$/.exec(id);
      if (!at || at[2] === 'errors') return null;
      const [, language, part] = at as unknown as [string, string, string];
      this.addWatchFile(join(LOCALES, 'en', `${part}.ts`));
      const { texts, missing } = withEnglish(...(await Promise.all([readTexts('en', part), readTexts(language, part)])));
      if (missing.length) this.info(`${language}/${part}: ${missing.length} not translated yet, shown in English (pnpm run texts lists them)`);
      return `export const texts = ${JSON.stringify(texts)};`;
    },
  };
}
