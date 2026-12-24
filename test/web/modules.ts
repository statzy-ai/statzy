import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

/** The web app's modules, read from their sources: which files each one brings, and which it loads on its own later. */

const sources = new Map<string, string>();

export function sourceOf(file: string): string {
  let text = sources.get(file);
  if (text === undefined) sources.set(file, (text = readFileSync(file, 'utf8')));
  return text;
}

/** An address of an import, resolved to its file: '../api' is web/src/api.ts, not the folder web/src/api beside it. */
export function resolveModule(from: string, address: string): string | undefined {
  const base = join(dirname(from), address);
  const found = [`${base}.ts`, `${base}.tsx`, base, join(base, 'index.ts'), join(base, 'index.tsx')].find((p) => existsSync(p) && statSync(p).isFile());
  return found && /\.(ts|tsx)$/.test(found) ? found : undefined;
}

/** The modules a file imports or re-exports statically (not `import type`, not `import()`). */
function imports(file: string): string[] {
  // Only names, braces and commas between the keyword and from: never across a statement.
  return [...sourceOf(file).matchAll(/^(?:import|export)\s+(?!type\b)[\w\s{},*$]*?from\s+'(\.[^']+)';?$/gm)].flatMap((m) => resolveModule(file, m[1]!) ?? []);
}

/** Every module a file reaches through static imports, itself included. */
export function reachOf(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [join(entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...imports(file));
  }
  return seen;
}

/** A module as the tests name it: from web/src, with forward slashes. */
export const moduleName = (file: string) => relative('web/src', file).replace(/\\/g, '/');
