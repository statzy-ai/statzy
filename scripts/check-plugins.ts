import { existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { checkPlugin } from '../src/plugin-kit.js';

/**
 * Checks every plugin the project ships, as `plugin check` checks one: `pnpm run check:plugins`. The components are
 * drawn with the real ECharts in the server's browser (the unit tests draw them against a fake one), light, dark and
 * at a phone's width; templates are tried on their sample, formats write a file, connectors load. It fails when one
 * plugin has a problem. `--pictures <folder>` keeps the drawings, in a folder named after each plugin's; folders given as arguments are
 * checked instead of all of them.
 */

/** The folders, in plugins/ and in the gallery's sources, that hold a plugin. */
export function shippedPlugins(root = '.'): string[] {
  return ['plugins', 'gallery/src'].flatMap((parent) => {
    const dir = resolve(root, parent);
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'plugin.json')))
      .map((e) => join(parent, e.name).replaceAll('\\', '/'))
      .sort();
  });
}

async function main(args: string[]): Promise<number> {
  const at = args.indexOf('--pictures');
  const pictures = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !pictures) {
    console.error('--pictures needs a folder: pnpm run check:plugins --pictures dist/plugin-pictures');
    return 2;
  }
  const named = args.filter((a, i) => a !== '--' && (at < 0 || (i !== at && i !== at + 1)));
  const folders = named.length ? named : shippedPlugins();
  let failed = 0;
  for (const folder of folders) {
    const result = await checkPlugin({ dir: resolve(folder), pluginsDir: resolve('plugins'), pictures: pictures ? join(pictures, basename(resolve(folder))) : undefined });
    const drawn = result.lines.filter((l) => l.startsWith('✓')).length;
    const warnings = result.lines.filter((l) => l.startsWith('!')).length;
    console.log(`${result.ok ? '✓' : '✗'} ${folder}: ${drawn} checked${warnings ? `, ${warnings} warnings` : ''}`);
    // A problem with its lines; warnings (a table that scrolls on a phone) only when asked for with plugin check.
    for (const line of result.lines.filter((l) => l.startsWith('✗'))) console.log(`    ${line}`);
    if (!result.ok) failed++;
  }
  const of = folders.length === 1 ? 'the plugin' : `${folders.length} plugins`;
  console.log(failed ? `${failed} of ${of} ${failed === 1 ? 'has' : 'have'} problems (✗ above).` : `${folders.length === 1 ? 'The plugin is' : `All ${of} are`} ready.`);
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) process.exitCode = await main(process.argv.slice(2));
