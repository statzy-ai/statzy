import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rules of styles.css that only work if what they name is drawn, and layers that must stay in their order. */

const css = readFileSync('web/src/styles.css', 'utf8');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [readFileSync(join(dir, e.name), 'utf8')] : []));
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

  it('style only classes the app draws (those it builds from a value are named by their start)', () => {
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) ?? [];
    const classes = new Set(selectors.filter((s) => !s.trim().startsWith('@')).flatMap((s) => (s.match(/\.[a-zA-Z_][\w-]*/g) ?? []).map((c) => c.slice(1))));
    const drawn = new Set([...sources('web/src'), readFileSync('web/index.html', 'utf8')].join('\n').match(/[\w-]+/g));
    // Built at run time: md-h1…md-h6 (GuideDocument), wf-<kind> (Wireframe), lt-<kind> (ListTable), status-<status> (ActionCard), align-<side> (Popover).
    const built = /^(md-h\d|wf-|lt-|status-|align-)/;
    expect([...classes].filter((c) => !drawn.has(c) && !built.test(c))).toEqual([]);
  });

  it('put a question asked while a dialog is open above the dialog', () => {
    const layer = (name: string) => Number(new RegExp(`--z-${name}:\\s*(\\d+);`).exec(css)?.[1]);
    const confirm = /\.confirm-backdrop\s*\{[^}]*z-index:\s*var\(--z-([\w-]+)\)/.exec(css)?.[1];
    expect(confirm).toBeDefined();
    expect(layer(confirm!)).toBeGreaterThan(layer('modal'));
  });
});
