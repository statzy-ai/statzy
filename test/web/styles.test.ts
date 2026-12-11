import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rules of styles.css that only work if what they name is drawn, and layers that must stay in their order. */

const css = readFileSync('web/src/styles.css', 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.tsx') ? [readFileSync(join(dir, e.name), 'utf8')] : []));
}

describe('styles', () => {
  it('hide on a wall screen only classes the app draws', () => {
    const rule = /((?:html\[data-present\][^,{]+,\s*)*html\[data-present\][^,{]+)\{\s*display: none !important;/.exec(css);
    expect(rule).not.toBeNull();
    const classes = [...new Set(rule![1]!.match(/\.[\w-]+/g)!.map((c) => c.slice(1)))];
    const drawn = sources('web/src').join('\n');
    const missing = classes.filter((c) => !new RegExp(`["'\` ]${c}["'\` $]`).test(drawn));
    expect(missing).toEqual([]);
    // The status strip above a dashboard is among them.
    expect(classes).toContain('strip');
  });

  it('put a question asked while a dialog is open above the dialog', () => {
    const layer = (name: string) => Number(new RegExp(`--z-${name}:\\s*(\\d+);`).exec(css)?.[1]);
    const confirm = /\.confirm-backdrop\s*\{[^}]*z-index:\s*var\(--z-([\w-]+)\)/.exec(css)?.[1];
    expect(confirm).toBeDefined();
    expect(layer(confirm!)).toBeGreaterThan(layer('modal'));
  });
});
