import { isTag, isText, type ChildNode, type Element } from 'domhandler';
import { parseMarkup } from '../markup.js';
import type { ComponentSpec } from '../plugins.js';
import { LANGUAGES, type Language } from '../shared/languages.js';
import type { DashboardDoc } from './validate.js';

/**
 * A dashboard in its reader's language (FEAT-25). The page keeps the texts
 * people read (its title, tabs and filter labels, its headings and
 * paragraphs, the words its components show) in the language it was written
 * in, and next to them their translations, by language: original text →
 * translation. A reader whose language has them gets the same page with its
 * words changed; data, bindings, names and numbers stay as they are.
 *
 * The translations follow the page: a text that changes loses its
 * translation (it shows in the original until someone translates it again),
 * and the ones of texts no longer on the page are dropped when it is saved.
 */

/**
 * How a component attribute holds words: one text; a comma separated list of
 * them (a table's headers); or comma separated key:Label items, more :parts
 * after it maybe, of which only each Label is words (a chart's choices).
 */
export type TextKind = 'words' | 'list' | 'keyed';
/** The attributes of each component that people read, by tag. */
export type TextAttributes = Map<string, Map<string, TextKind>>;

/** A text of the page to translate, where it was first seen, and whether it is an item of a list (no commas or new colons then). */
export interface PageText {
  text: string;
  where: string;
  list?: true;
}

/** A language's translations: original text → translated text. */
export type Translations = Record<string, string>;

/** Most texts a page keeps translated, per language. */
export const MAX_TEXTS = 3000;
/** Longest text or translation. */
export const MAX_TEXT = 2000;

/** Attributes any element may have that people read (a hint, a block's description). */
const READ_ATTRIBUTES = ['title', 'alt', 'aria-label', 'placeholder', 'data-description'];
const BINDINGS = /\{\{[\s\S]*?\}\}/g;

/** A text as the page's translations key it: its spaces collapsed. */
export const normalText = (s: string) => s.replace(/\s+/g, ' ').trim();
const normal = normalText;
/** Words to translate: a letter outside the text's bindings. */
const hasWords = (s: string) => /\p{L}/u.test(s.replace(BINDINGS, ''));
/** The bindings of a text, sorted, spaces inside them aside: a translation keeps the same ones. */
const bindingsOf = (s: string) => (s.match(BINDINGS) ?? []).map((b) => b.replace(/\s+/g, '')).sort();
const listOf = (value: string) =>
  value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
/** The Label of a key:Label item, if it has one. */
const labelOf = (item: string) => item.split(':')[1]?.trim() || undefined;
/** A key:Label item with its Label changed. */
const withLabel = (item: string, label: string) => {
  const parts = item.split(':');
  parts[1] = label;
  return parts.map((s) => s.trim()).join(':');
};

/** The attributes of the components people read, from their manifests. */
export function textAttributes(components: Map<string, ComponentSpec>): TextAttributes {
  const out: TextAttributes = new Map();
  for (const [tag, spec] of components) {
    const attrs = new Map<string, TextKind>();
    for (const [name, a] of Object.entries(spec.attributes)) if (a.text) attrs.set(name, a.text);
    if (attrs.size) out.set(tag, attrs);
  }
  return out;
}

function parse(html: string) {
  return parseMarkup(html, { withStartIndices: true, withEndIndices: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
}

/** Each place of the page's html with words, in the page's order: text between tags, and attributes people read. */
function visitHtml(
  html: string,
  attrs: TextAttributes,
  on: { text(node: ChildNode & { data: string }, where: string): void; attribute(el: Element, name: string, kind: TextKind, where: string): void },
) {
  if (!html) return;
  const walk = (nodes: ChildNode[], block: string) => {
    for (const node of nodes) {
      if (isText(node)) {
        if (hasWords(node.data)) on.text(node, block);
      } else if (isTag(node)) {
        const here = node.attribs['data-block']?.trim() || block;
        const own = attrs.get(node.name);
        for (const name of Object.keys(node.attribs)) {
          const kind = own?.get(name) ?? (READ_ATTRIBUTES.includes(name) ? 'words' : undefined);
          if (kind) on.attribute(node, name, kind, `${here} · ${node.name} ${name}`);
        }
        walk(node.children, here);
      }
    }
  };
  walk(parse(html).children, 'page');
}

/** What the page's declarations say to people: each text with where it is, and a change of it. */
function visitDoc(doc: DashboardDoc, on: (value: string | undefined, where: string) => string | undefined): DashboardDoc {
  const out: DashboardDoc = { ...doc, title: on(doc.title, 'title') ?? doc.title };
  if (doc.description !== undefined) out.description = on(doc.description, 'description');
  if (doc.tabs) out.tabs = doc.tabs.map((t) => ({ ...t, label: on(t.label, 'tab') ?? t.label }));
  if (doc.filters) {
    out.filters = doc.filters.map((f) => {
      const g = { ...f, label: on(f.label, 'filter') };
      if (g.label === undefined) delete g.label;
      if (g.type === 'search' && g.placeholder !== undefined) g.placeholder = on(g.placeholder, 'filter hint');
      if ((g.type === 'number_range' || g.type === 'parameter') && g.unit !== undefined) g.unit = on(g.unit, 'filter unit');
      return g;
    });
  }
  const labelled = <T extends { label?: string | undefined }>(record: Record<string, T> | undefined, where: string, more?: (entry: T) => T) => {
    if (!record) return record;
    const next: Record<string, T> = Object.create(null) as Record<string, T>;
    for (const [name, entry] of Object.entries(record)) {
      let e = { ...entry };
      if (e.label !== undefined) e.label = on(e.label, where);
      if (more) e = more(e);
      next[name] = e;
    }
    return next;
  };
  if (doc.data) out.data = labelled(doc.data, 'download name');
  if (doc.drill) {
    out.drill = labelled(doc.drill, 'detail list', (d) => {
      if (!d.headers) return d;
      const headers: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const [column, title] of Object.entries(d.headers)) headers[column] = on(title, 'detail column') ?? title;
      return { ...d, headers };
    });
  }
  if (doc.edits) out.edits = labelled(doc.edits, 'editable table');
  return out;
}

/** The texts of a page people read, once each, in the page's order. */
export function pageTexts(doc: DashboardDoc, attrs: TextAttributes): PageText[] {
  const seen = new Map<string, PageText>();
  const add = (raw: string | undefined, where: string, list = false) => {
    if (raw === undefined) return;
    const text = normal(raw);
    if (!text || !hasWords(text) || text.length > MAX_TEXT) return;
    const known = seen.get(text);
    if (!known) seen.set(text, list ? { text, where, list: true } : { text, where });
    else if (list) known.list = true;
  };
  visitDoc(doc, (value, where) => {
    add(value, where);
    return value;
  });
  visitHtml(doc.html, attrs, {
    text: (node, where) => add(node.data, where),
    attribute: (el, name, kind, where) => {
      const value = el.attribs[name] ?? '';
      if (kind === 'list') for (const item of listOf(value)) add(item, where, true);
      else if (kind === 'keyed') for (const item of listOf(value)) add(labelOf(item), where, true);
      else add(value, where);
    },
  });
  return [...seen.values()];
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Where a start tag ends (the index after its ">"), skipping ">" inside quoted values. */
function startTagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start + 1; i < html.length; i++) {
    const ch = html[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i + 1;
  }
  return html.length;
}

/** The page with its texts in another language: those with a translation change, the rest stay as written. */
export function translateDoc(doc: DashboardDoc, translations: Translations, attrs: TextAttributes): DashboardDoc {
  const t = (value: string) => {
    const key = normal(value);
    return Object.hasOwn(translations, key) ? translations[key]! : null;
  };
  const out = visitDoc(doc, (value) => (value === undefined ? value : (t(value) ?? value)));
  // The html, changed from its end so each place found stays where it was.
  const edits: { start: number; end: number; text: string }[] = [];
  const tags = new Map<Element, Record<string, string>>();
  visitHtml(doc.html, attrs, {
    text: (node) => {
      const to = t(node.data);
      if (to === null || node.startIndex === null || node.endIndex === null) return;
      const raw = doc.html.slice(node.startIndex, node.endIndex + 1);
      const lead = /^\s*/.exec(raw)![0];
      const trail = /\s*$/.exec(raw)![0];
      edits.push({ start: node.startIndex, end: node.endIndex + 1, text: lead + escapeText(to) + trail });
    },
    attribute: (el, name, kind) => {
      const value = el.attribs[name] ?? '';
      let to: string | null;
      if (kind === 'list' || kind === 'keyed') {
        const items = listOf(value);
        const changed = items.map((item) => {
          if (kind === 'list') return t(item) ?? item;
          const label = labelOf(item);
          const to = label === undefined ? null : t(label);
          return to === null ? item : withLabel(item, to);
        });
        to = changed.some((item, i) => item !== items[i]) ? changed.join(', ') : null;
      } else to = t(value);
      if (to === null) return;
      tags.set(el, { ...(tags.get(el) ?? {}), [name]: to });
    },
  });
  for (const [el, changes] of tags) {
    if (el.startIndex === null) continue;
    const attribs = { ...el.attribs, ...changes };
    const tag = `<${el.name}${Object.entries(attribs)
      .map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`))
      .join('')}>`;
    edits.push({ start: el.startIndex, end: startTagEnd(doc.html, el.startIndex), text: tag });
  }
  edits.sort((a, b) => b.start - a.start);
  let html = doc.html;
  for (const e of edits) html = html.slice(0, e.start) + e.text + html.slice(e.end);
  return { ...out, html };
}

/** A translation is too long for its text: room to say it otherwise, not a paragraph for a word. */
const tooLong = (text: string, translation: string) => translation.length > Math.min(MAX_TEXT, Math.max(60, text.length * 3));

/**
 * One language's translations checked against the page: those of texts the
 * page no longer has are dropped (kept: the rest); a translation that loses
 * or adds a binding, puts a comma in an item of a list (or a colon its text
 * has not) or runs far longer than its text is a problem, said in a sentence
 * for the person or the model.
 */
export function checkTranslations(texts: PageText[], translations: Translations): { kept: Translations; problems: string[] } {
  const byText = new Map(texts.map((p) => [p.text, p]));
  const kept: Translations = Object.create(null) as Translations;
  const problems: string[] = [];
  for (const [rawKey, rawValue] of Object.entries(translations)) {
    const key = normal(rawKey);
    const text = byText.get(key);
    const value = normal(rawValue);
    if (!text || !value) continue;
    const q = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s);
    if (bindingsOf(key).join('\n') !== bindingsOf(value).join('\n')) {
      problems.push(`"${q(value)}" must keep the {{…}} of "${q(key)}" exactly, and add none.`);
    } else if (text.list && (value.includes(',') || (value.includes(':') && !key.includes(':')))) {
      problems.push(`"${q(value)}" is an item of a comma separated list: write it without commas or colons.`);
    } else if (tooLong(key, value)) {
      problems.push(`"${q(value)}" is much longer than "${q(key)}": say it in about as many words.`);
    } else kept[key] = value;
  }
  return { kept, problems };
}

/**
 * The page's translations, each language's against the page as it is now:
 * texts it no longer has are dropped, and so are languages left with none.
 * Checked translations never become problems by this; ones that would are dropped.
 */
export function pruneTexts(doc: DashboardDoc, attrs: TextAttributes): DashboardDoc {
  if (!doc.texts) return doc;
  const texts = pageTexts(doc, attrs);
  const next: NonNullable<DashboardDoc['texts']> = {};
  for (const [lang, translations] of Object.entries(doc.texts) as [Language, Translations][]) {
    if (lang === doc.language || !Object.hasOwn(LANGUAGES, lang)) continue;
    const { kept } = checkTranslations(texts, translations);
    if (Object.keys(kept).length) next[lang] = kept;
  }
  const { texts: _old, ...rest } = doc;
  return Object.keys(next).length ? { ...rest, texts: next } : rest;
}

/** How much of the page a language has translated: the page's texts, and how many of them it has. */
export function coverage(texts: PageText[], translations: Translations | undefined): { total: number; translated: number } {
  const have = translations ?? {};
  return { total: texts.length, translated: texts.filter((p) => Object.hasOwn(have, p.text)).length };
}
