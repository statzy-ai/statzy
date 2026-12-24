import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../../web/src/locales/en';
import { PARTS, type TextPart } from '../../web/src/locales/parts';
import { moduleName, reachOf, resolveModule, sourceOf } from './modules';

/**
 * Each page loads the parts of the texts it shows (locales/parts.ts) and no others, so a page that shows a text of a
 * part it does not load would show the text's key. Here every file the app loads on its own is followed, with the
 * parts that are there when it opens: those of whoever loads it, and those it asks for (withTexts).
 */

const files = import.meta.glob('../../web/src/locales/en/*.ts', { eager: true });
const partOf = new Map<string, TextPart>();
for (const [file, module] of Object.entries(files)) {
  const part = /(\w+)\.ts$/.exec(file)![1] as TextPart;
  for (const key of Object.keys((module as { texts: object }).texts)) partOf.set(key, part);
}
const keys = Object.keys(en);

/** The texts a module names: a key written whole, or built from its beginning ('team.' + x, `team.${x}`); a count's two forms go with their key. */
const named = new Map<string, string[]>();
function textsOf(file: string): string[] {
  let found = named.get(file);
  if (!found) {
    const code = sourceOf(file);
    const whole = new Set([...code.matchAll(/['"`]([\w.-]+)['"`]/g)].map((m) => m[1]!));
    const beginnings = [...code.matchAll(/`([\w-]+\.[\w.-]*)\$\{/g), ...code.matchAll(/['"]([\w-]+\.[\w.-]*)['"]\s*\+/g)].map((m) => m[1]!);
    found = keys.filter((k) => whole.has(k) || whole.has(k.replace(/\.(one|other)$/, '')) || beginnings.some((b) => k.startsWith(b)));
    named.set(file, found);
  }
  return found;
}

interface Entry {
  file: string;
  /** What is loaded whoever opens it: only what every way to it brings. */
  parts: Set<string>;
}

/** Every file loaded on its own, from the app's first one, with the parts there when it opens. */
function entries(): Map<string, Entry> {
  const main = join('web/src/main.tsx');
  const found = new Map<string, Entry>([[main, { file: main, parts: new Set(['start']) }]]);
  const queue = [main];
  while (queue.length) {
    const from = found.get(queue.shift()!)!;
    for (const module of reachOf(from.file)) {
      const code = sourceOf(module);
      for (const m of code.matchAll(/(withTexts\(\s*\(\) => )?import\('(\.[^']+)'\)((?:,\s*'\w+')*)/g)) {
        const file = resolveModule(module, m[2]!);
        if (!file) continue;
        const asked = m[1] ? [...m[3]!.matchAll(/'(\w+)'/g)].map((x) => x[1]!) : [];
        // main.tsx asks for a link's texts before it draws one.
        if (moduleName(file) === 'startShared.tsx') asked.push(...[...code.matchAll(/wantTexts\('(\w+)'\)/g)].map((x) => x[1]!));
        const parts = new Set([...from.parts, ...asked]);
        const had = found.get(file);
        // Two ways to it: only what both bring is sure to be there.
        const sure = had ? new Set([...had.parts].filter((p) => parts.has(p))) : parts;
        if (had && had.parts.size === sure.size) continue;
        found.set(file, { file, parts: sure });
        queue.push(file);
      }
    }
  }
  return found;
}

describe('the texts of each page', () => {
  const all = entries();

  it('follow every file the app loads on its own', () => {
    const names = [...all.keys()].map(moduleName);
    for (const name of ['startApp.tsx', 'startShared.tsx', 'pages/Login.tsx', 'pages/AdminTeam.tsx', 'pages/AdminAudit.tsx', 'pages/dashboard/SharePanel.tsx', 'pages/AdminAssistant.tsx', 'pages/ChatPanel.tsx'])
      expect(names, name).toContain(name);
  });

  it('are in the parts it loads', () => {
    const lost: string[] = [];
    for (const { file, parts } of all.values()) {
      for (const module of reachOf(file)) {
        for (const key of textsOf(module)) {
          const part = partOf.get(key)!;
          if (!parts.has(part)) lost.push(`${moduleName(file)} shows '${key}' (in ${moduleName(module)}) without the part '${part}': load it (withTexts), or move the text to 'common' or 'start'`);
        }
        // Errors kept in the state of the chat are translated as they come: their texts are there before it opens.
        if (/\btranslateError\(/.test(sourceOf(module)) && moduleName(module) === 'pages/chat/events.ts' && !parts.has('errors')) lost.push(`${moduleName(file)} translates errors without their part`);
      }
    }
    expect([...new Set(lost)]).toEqual([]);
  });

  it('leave the sign-in page and a link’s dashboard with little to read', () => {
    const size = (...parts: TextPart[]) => keys.filter((k) => parts.includes(partOf.get(k)!)).reduce((n, k) => n + k.length + en[k as keyof typeof en].length, 0);
    const whole = size(...PARTS);
    expect(size('start') / whole).toBeLessThan(0.12);
    expect(size('start', 'view') / whole).toBeLessThan(0.18);
  });

  it('are each in one part, and shown by some page', () => {
    expect([...new Set(partOf.values())].sort()).toEqual([...PARTS].sort());
    expect(Object.values(files).reduce<number>((n, m) => n + Object.keys((m as { texts: object }).texts).length, 0)).toBe(keys.length);
    // A text no page names is kept in every language for nothing: take it out.
    const shown = new Set([...all.keys()].flatMap((file) => [...reachOf(file)]).flatMap(textsOf));
    expect(keys.filter((k) => !shown.has(k))).toEqual([]);
  });
});
