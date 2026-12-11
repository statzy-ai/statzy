import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The activity log's actions as the server's code records them, read from its source: for the tests of their kinds and labels. */

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
  });
}

/** The actions the server's code records: by its routes (audited), and by the calls that write to the log. */
export function recordedActions(): Map<string, string> {
  const root = join(__dirname, '../../src');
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
