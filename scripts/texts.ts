/**
 * What is not translated yet: `pnpm run texts`.
 *
 * English is the text everyone writes; another language may come later, by
 * whoever speaks it. Until then the interface shows the English text
 * (vite.texts.ts), and this lists each one with its file. With --strict it
 * fails when there is any: a release needs them all (scripts/release.ts).
 */
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGES as CORE } from '../web/core/messages.js';
import { MESSAGES as FRAME } from '../web/frame/messages.js';
import { readTexts, textParts } from '../vite.texts.js';
import { LANGUAGES } from '../src/shared/languages.js';
import { NOT_FOR_PEOPLE, serverCodes } from './server-codes.js';

export interface Missing {
  language: string;
  /** Where the translation goes. */
  file: string;
  key: string;
  /** What it says in English, or where the server says it. */
  english: string;
}

/** The keys of the reference a translation does not have. */
const lacking = (reference: Iterable<string>, translated: object) => [...reference].filter((key) => !Object.hasOwn(translated, key));

export async function missingTexts(): Promise<Missing[]> {
  const out: Missing[] = [];
  const codes = serverCodes();
  const parts = await Promise.all(textParts().map(async (part) => ({ part, english: await readTexts('en', part) })));
  for (const language of Object.keys(LANGUAGES).filter((l): l is Exclude<keyof typeof LANGUAGES, 'en'> => l !== 'en')) {
    for (const { part, english } of parts) {
      const file = `web/src/locales/${language}/${part}.ts`;
      for (const key of lacking(Object.keys(english), await readTexts(language, part))) out.push({ language, file, key, english: english[key]! });
    }
    const file = `web/src/locales/${language}/errors.ts`;
    for (const code of lacking(codes.keys(), await readTexts(language, 'errors'))) if (!NOT_FOR_PEOPLE.has(code)) out.push({ language, file, key: code, english: `said in ${codes.get(code)!}` });
    for (const [where, messages] of [['web/frame/messages.ts', FRAME], ['web/core/messages.ts', CORE]] as const) {
      const english: Record<string, string> = messages.en;
      for (const key of lacking(Object.keys(english), messages[language])) out.push({ language, file: where, key, english: english[key]! });
    }
  }
  return out;
}

/** The list, by language and file, as Markdown: read in a terminal, and as the summary of a run on GitHub. */
export function report(missing: Missing[]): string {
  if (!missing.length) return 'Every text is translated.';
  const byFile = new Map<string, Missing[]>();
  for (const m of missing) byFile.set(`${m.language}: ${m.file}`, [...(byFile.get(`${m.language}: ${m.file}`) ?? []), m]);
  return [...byFile].map(([title, list]) => `${title} (${list.length})\n${list.map((m) => `- \`${m.key}\`: ${m.english}`).join('\n')}`).join('\n\n');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const missing = await missingTexts();
  console.log(report(missing));
  if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], `### Texts not translated yet\n\n${report(missing)}\n`);
  if (missing.length && process.argv.includes('--strict')) process.exit(1);
}
