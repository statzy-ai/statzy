import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rules of styles.css that only work if what they name is drawn, and layers that must stay in their order. */

const css = readFileSync('web/src/styles.css', 'utf8');

/** Each declaration of a stylesheet, with its rule's selector and the at-rules around it. */
function declarations(text: string): { selector: string; within: string[]; prop: string; value: string }[] {
  const out: { selector: string; within: string[]; prop: string; value: string }[] = [];
  const stack: string[] = [];
  let buffer = '';
  let quote = '';
  const flush = () => {
    const at = buffer.indexOf(':');
    if (at > 0 && stack.length) out.push({ selector: stack.at(-1)!, within: stack.slice(0, -1), prop: buffer.slice(0, at).trim(), value: buffer.slice(at + 1).trim() });
    buffer = '';
  };
  for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '')) {
    // A ; or a brace inside a string (a data: address) is part of the value.
    if (quote) {
      if (ch === quote) quote = '';
      buffer += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      buffer += ch;
    } else if (ch === '{') {
      stack.push(buffer.trim());
      buffer = '';
    } else if (ch === '}') {
      flush();
      stack.pop();
    } else if (ch === ';') flush();
    else buffer += ch;
  }
  return out;
}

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
    // Built at run time: md-h1…md-h6 (GuideDocument), wf-<kind> (Wireframe), lt-<kind> (ListTable), status-<status> (ActionCard), align-<side> (Popover), size-<size> (Dialog).
    const built = /^(md-h\d|wf-|lt-|status-|align-|size-)/;
    expect([...classes].filter((c) => !drawn.has(c) && !built.test(c))).toEqual([]);
  });

  it('use the tokens: every font size is a step of the type scale, every color one of the theme', () => {
    const offScale: string[] = [];
    const literal: string[] = [];
    for (const d of declarations(css)) {
      // Tokens are where values are written; a mask's colors are only its transparency.
      if (d.prop.startsWith('--') || /mask/.test(d.prop)) continue;
      if (d.prop === 'font-size' && !/^(var\(--text-[\w-]+\)|inherit|0|[\d.]+(em|%))$/.test(d.value)) offScale.push(`${d.selector} { ${d.prop}: ${d.value} }`);
      // Printed on white paper whatever the theme; the brand's own mark; a QR code, read on white; previews of another design's colors.
      const exempt = d.within.some((w) => w.startsWith('@media print')) || /\.(statzy-mark|tf-qr|ds-preview|ds-swatches|look-preview)\b/.test(d.selector);
      if (!exempt && /#[\da-f]{3,8}\b|\b(rgba?|hsla?)\(/i.test(d.value)) literal.push(`${d.selector} { ${d.prop}: ${d.value} }`);
    }
    expect(offScale).toEqual([]);
    expect(literal).toEqual([]);
  });

  it('put a question asked while a dialog is open above the dialog', () => {
    const layer = (name: string) => Number(new RegExp(`--z-${name}:\\s*(\\d+);`).exec(css)?.[1]);
    const confirm = /\.confirm-backdrop\s*\{[^}]*z-index:\s*var\(--z-([\w-]+)\)/.exec(css)?.[1];
    expect(confirm).toBeDefined();
    expect(layer(confirm!)).toBeGreaterThan(layer('modal'));
  });
});
