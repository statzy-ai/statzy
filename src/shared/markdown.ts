/**
 * The part of Markdown the assistant writes and team guides use: paragraphs,
 * headings of six levels, lists (nested, numbered from any number, task
 * items), tables (with or without the pipes at the ends), fenced code blocks,
 * block quotes, horizontal rules, emphasis, strikethrough, inline code, links
 * and bare web addresses, and backslash escapes. The result is a tree that the
 * web app draws as elements, never as HTML. Each block knows the line it
 * starts on, so a page can go to a line.
 */

export type Align = 'left' | 'right' | 'center' | null;

export type MdBlock =
  | { kind: 'paragraph'; lines: string[]; line: number }
  | { kind: 'heading'; level: number; text: string; line: number }
  | { kind: 'list'; ordered: boolean; start: number; items: MdItem[]; line: number }
  | { kind: 'table'; head: string[]; align: Align[]; rows: string[][]; line: number }
  /** line is the opening fence's; the code starts on the next one. lang is the first word after the fence, or ''. */
  | { kind: 'code'; lang: string; text: string; line: number }
  | { kind: 'quote'; blocks: MdBlock[]; line: number }
  | { kind: 'rule'; line: number };

export interface MdItem {
  text: string;
  children: MdBlock[];
  line: number;
  /** A task item ("- [ ] to do", "- [x] done"): whether it is done. Absent on other items. */
  checked?: boolean;
}

/** A task item's mark at the start of its text, and the spaces after it. */
const TASK = /^\[([ xX])\](?:[ \t]+|$)/;

function itemOf(text: string, line: number): MdItem {
  const task = TASK.exec(text);
  if (!task) return { text, children: [], line };
  return { text: text.slice(task[0].length), children: [], line, checked: task[1] !== ' ' };
}

export interface MdOptions {
  /** A YAML header between --- lines at the very top is a code block, not a rule and a paragraph. */
  frontMatter?: boolean;
}

// [^\n] rather than . for the rest of a line: . stops at U+2028 and U+2029, which made $ fail
// and every split of a run of spaces be tried again.
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+([^\n]*)$/;
/*
 * Every pattern here runs on text the model wrote, line by line, so each one is
 * linear in the length of the line: no two quantifiers can match the same
 * characters. Whatever would need that is done with a loop instead.
 */
const HEADING_START = /^\s{0,3}(#{1,6})[ \t]+([^\n]*)$/;
/** Quotes inside quotes deeper than this are text: each level is a call, and a line of > would run out of stack. */
const MAX_DEPTH = 20;
const RULE_CELL = /^:?-{2,}:?$/;

/** A heading line's level and text ("## Title ##" gives 2 and "Title"), or null when the line is not a heading. */
function headingOf(line: string): { level: number; text: string } | null {
  const m = HEADING_START.exec(line);
  if (!m) return null;
  let text = m[2]!.trimEnd();
  // A closing run of # goes when a space comes before it (or it is all there is).
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  if (end < text.length && (end === 0 || text[end - 1] === ' ' || text[end - 1] === '\t')) text = text.slice(0, end).trimEnd();
  return { level: m[1]!.length, text };
}

/** A line that underlines the one above as a heading: === for level 1, --- for level 2. */
const UNDERLINE = /^ {0,3}(=+|-{2,})[ \t]*$/;

/** Up to three spaces, then three or more ` or ~: the start of a fenced code block, with the word after it. */
function fenceOf(line: string): { mark: string; size: number; lang: string } | null {
  let at = 0;
  while (at < 3 && line[at] === ' ') at++;
  const mark = line[at];
  if (mark !== '`' && mark !== '~') return null;
  let end = at;
  while (line[end] === mark) end++;
  if (end - at < 3) return null;
  const info = line.slice(end).trim();
  // A backtick fence's words never hold a backtick (that line is inline code).
  if (mark === '`' && info.includes('`')) return null;
  return { mark, size: end - at, lang: info.split(/\s/)[0] ?? '' };
}

/** Whether a line closes a fence: the same mark, at least as many, and nothing after them. */
function closesFence(line: string, fence: { mark: string; size: number }): boolean {
  const s = line.trim();
  if (s.length < fence.size || line.length - line.trimStart().length > 3) return false;
  for (const ch of s) if (ch !== fence.mark) return false;
  return true;
}

/** Three or more -, * or _ (the same one), maybe with spaces between: a horizontal rule. */
function isRule(line: string): boolean {
  const s = line.trim();
  const mark = s[0];
  if (mark !== '-' && mark !== '*' && mark !== '_') return false;
  let count = 0;
  for (const ch of s) {
    if (ch === mark) count++;
    else if (ch !== ' ' && ch !== '\t') return false;
  }
  return count >= 3;
}

/** A line of a block quote: up to three spaces, then ">". */
const isQuote = (line: string) => line.trimStart().startsWith('>') && line.length - line.trimStart().length <= 3;

/** A quote line without its ">" and the one space after it. */
function unquote(line: string): string {
  const s = line.trimStart().slice(1);
  return s.startsWith(' ') ? s.slice(1) : s;
}

/** The line under a table's head: cells of dashes, each maybe with a colon at either end. */
function isTableRule(line: string): boolean {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  if (!s) return false;
  return s.split('|').every((cell) => RULE_CELL.test(cell.trim()));
}

function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function alignOf(rule: string): Align {
  const r = rule.trim();
  if (r.startsWith(':') && r.endsWith(':')) return 'center';
  if (r.endsWith(':')) return 'right';
  if (r.startsWith(':')) return 'left';
  return null;
}

/** The core of a number cell once the emphasis and spaces around it are gone: signed, maybe with % or a currency. */
const NUMBER = /^[-+−]?[$€£]?\s?\d[\d.,\s]*(?:%|€|\$|US\$|£|[kKMB])?$/;
const EDGE = /[*_\s]/;

/** A cell with only a number, maybe bold, signed, or with % or a currency. */
function isNumber(cell: string): boolean {
  let start = 0;
  let end = cell.length;
  while (start < end && EDGE.test(cell[start]!)) start++;
  while (end > start && EDGE.test(cell[end - 1]!)) end--;
  return NUMBER.test(cell.slice(start, end));
}

/** Columns without an alignment whose cells are all numbers are aligned right. */
function numericAlign(align: Align[], rows: string[][]): Align[] {
  return align.map((a, j) => {
    if (a) return a;
    const values = rows.map((r) => (r[j] ?? '').trim()).filter(Boolean);
    return values.length > 0 && values.every(isNumber) ? 'right' : null;
  });
}

const indentOf = (line: string) => (/^\s*/.exec(line)?.[0] ?? '').replace(/\t/g, '    ').length;

/** Removes up to n columns of indentation (a tab counts four): a fenced block inside a list item keeps its own. */
function dedent(line: string, n: number): string {
  let at = 0;
  let width = 0;
  while (at < line.length && width < n && (line[at] === ' ' || line[at] === '\t')) width += line[at++] === '\t' ? 4 : 1;
  return line.slice(at);
}

/** Whether a line starts a block of its own, ending the paragraph before it. */
function startsBlock(line: string): boolean {
  return Boolean(ITEM.exec(line)) || headingOf(line) !== null || line.trim().startsWith('|') || fenceOf(line) !== null || isQuote(line) || isRule(line);
}

/**
 * Whether the lines between two "---" read as a YAML header: the first names a key, and every other is a key,
 * an item, a comment, a blank or the indented rest of one. A document that opens with a horizontal rule and has
 * another further down holds prose between them, not a header.
 */
function looksLikeHeader(inner: string[]): boolean {
  if (!/^[A-Za-z_][\w.-]*\s*:/.test(inner[0] ?? '')) return false;
  return inner.every((l) => !l.trim() || /^\s/.test(l) || /^[A-Za-z_][\w.-]*\s*:/.test(l) || /^-(\s|$)/.test(l) || l.startsWith('#'));
}

export function parseMarkdown(text: string, options: MdOptions = {}): MdBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (options.frontMatter && lines[0]?.trim() === '---') {
    const close = lines.findIndex((l, j) => j > 0 && l.trim() === '---');
    if (close > 0 && looksLikeHeader(lines.slice(1, close))) {
      const header: MdBlock = { kind: 'code', lang: 'yaml', text: lines.slice(1, close).join('\n'), line: 1 };
      return [header, ...parseLines(lines.slice(close + 1), close + 1, 0)];
    }
  }
  return parseLines(lines, 0, 0);
}

/**
 * The blocks of some lines; offset is the number of lines before the first one, so each block knows its line.
 * depth counts the quotes and list items around them.
 */
function parseLines(lines: string[], offset: number, depth: number): MdBlock[] {
  const blocks: MdBlock[] = [];
  let i = 0;
  const lineNo = (index: number) => index + 1 + offset;

  /**
   * Whether the line at index is a table's head: the line under it is a rule of dashes. A head without the pipe at
   * its start needs a pipe in both lines and as many cells in each, so "a | b" over "--- | ---" is a table and a line
   * of text over "---" stays a heading.
   */
  const tableAt = (index: number): 'piped' | 'bare' | null => {
    const line = lines[index]!;
    const rule = lines[index + 1];
    if (rule === undefined || !isTableRule(rule)) return null;
    if (line.trim().startsWith('|')) return 'piped';
    return line.includes('|') && rule.includes('|') && cells(line).length === cells(rule).length ? 'bare' : null;
  };

  /** Reads a fenced code block from its opening line at i; its lines lose up to indent spaces. Unclosed, it runs to the end. */
  const readFence = (indent: number): Extract<MdBlock, { kind: 'code' }> => {
    const fence = fenceOf(dedent(lines[i]!, indent))!;
    const start = i;
    const code: string[] = [];
    i++;
    while (i < lines.length && !closesFence(dedent(lines[i]!, indent), fence)) code.push(dedent(lines[i++]!, indent));
    if (i < lines.length) i++;
    return { kind: 'code', lang: fence.lang, text: code.join('\n'), line: lineNo(start) };
  };

  /** Reads a list starting at line i whose items are indented `indent` spaces. */
  const readList = (indent: number): Extract<MdBlock, { kind: 'list' }> => {
    const first = ITEM.exec(lines[i]!)!;
    const ordered = /\d/.test(first[2]!);
    const list: Extract<MdBlock, { kind: 'list' }> = { kind: 'list', ordered, start: ordered ? parseInt(first[2]!, 10) : 1, items: [], line: lineNo(i) };
    /** Whether a blank line came since the item's first line: what follows it is a block of the item, not more of its text. */
    let afterBlank = false;
    while (i < lines.length) {
      const line = lines[i]!;
      if (!line.trim()) {
        // A blank line keeps the list going when more of it follows.
        let j = i + 1;
        while (j < lines.length && !lines[j]!.trim()) j++;
        const next = lines[j];
        if (next === undefined) break;
        const m = ITEM.exec(next);
        const sameList = m && indentOf(next) === indent && /\d/.test(m[2]!) === ordered;
        if (!sameList && !(indentOf(next) > indent)) break;
        i = j;
        afterBlank = true;
        continue;
      }
      const m = ITEM.exec(line);
      const lineIndent = indentOf(line);
      if (m && lineIndent === indent) {
        if (/\d/.test(m[2]!) !== ordered) break;
        list.items.push(itemOf(m[3]!, lineNo(i)));
        afterBlank = false;
        i++;
        continue;
      }
      const item = list.items.at(-1);
      if (!item || lineIndent <= indent) break;
      if (m) item.children.push(readList(lineIndent));
      else if (fenceOf(line.trimStart())) item.children.push(readFence(lineIndent));
      else if (afterBlank || startsBlock(line.trimStart())) {
        // A paragraph after a blank line, or a table, quote or heading inside the item: blocks of
        // their own, read like any others from the item's indented lines.
        const start = i;
        const inner: string[] = [];
        while (i < lines.length && lines[i]!.trim() && indentOf(lines[i]!) > indent) inner.push(lines[i++]!);
        const cut = Math.min(...inner.map(indentOf));
        item.children.push(...parseLines(inner.map((l) => dedent(l, cut)), start + offset, depth + 1));
      } else {
        item.text += `\n${line.trim()}`;
        i++;
      }
    }
    return list;
  };

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = headingOf(line);
    if (heading !== null) {
      blocks.push({ kind: 'heading', level: heading.level, text: heading.text, line: lineNo(i) });
      i++;
      continue;
    }
    // A line of text on its own, underlined with === or ---, is a heading too.
    const under = UNDERLINE.exec(lines[i + 1] ?? '');
    if (under && !startsBlock(line) && !UNDERLINE.test(line)) {
      blocks.push({ kind: 'heading', level: under[1]![0] === '=' ? 1 : 2, text: line.trim(), line: lineNo(i) });
      i += 2;
      continue;
    }
    if (fenceOf(line)) {
      blocks.push(readFence(indentOf(line)));
      continue;
    }
    if (isQuote(line) && depth < MAX_DEPTH) {
      const start = i;
      const inner: string[] = [];
      while (i < lines.length && isQuote(lines[i]!)) inner.push(unquote(lines[i++]!));
      blocks.push({ kind: 'quote', blocks: parseLines(inner, start + offset, depth + 1), line: lineNo(start) });
      continue;
    }
    // Before lists: "- - -" and "* * *" are rules, not items.
    if (isRule(line)) {
      blocks.push({ kind: 'rule', line: lineNo(i) });
      i++;
      continue;
    }
    const table = tableAt(i);
    if (table) {
      const start = i;
      const head = cells(line);
      const align = cells(lines[i + 1]!).map(alignOf);
      const rows: string[][] = [];
      // A row starts with a pipe; in a table whose head has none, a line with a pipe that starts no other block is one too.
      const isRow = (l: string) => l.trim().startsWith('|') || (table === 'bare' && l.includes('|') && !startsBlock(l));
      i += 2;
      while (i < lines.length && isRow(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push({ kind: 'table', head, align: numericAlign(align, rows), rows, line: lineNo(start) });
      continue;
    }
    if (ITEM.exec(line)) {
      blocks.push(readList(indentOf(line)));
      continue;
    }
    const start = i;
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!) && !(i > start && tableAt(i))) {
      para.push(lines[i]!.trim());
      i++;
    }
    if (!para.length) {
      // A line starting with "|" that is not a table: keep it as text.
      para.push(line.trim());
      i++;
    }
    blocks.push({ kind: 'paragraph', lines: para, line: lineNo(start) });
  }
  return blocks;
}

/**
 * A line's spans. The words of strong, em, strike and a link hold marks of their own, as written (an escape still
 * escaped), for the drawer to read again; a text's and a code span's are shown as they are.
 */
export type MdSpan =
  | { kind: 'text' | 'strong' | 'em' | 'strike' | 'code'; text: string }
  /**
   * [text](href), or ![text](href) for a picture, which is never loaded: only linked to. auto: a web address written
   * on its own (https://… or <https://…>), whose words are the address, with no marks.
   */
  | { kind: 'link'; text: string; href: string; image?: boolean; auto?: boolean };

/*
 * Before the marks are read, each code span and each escaped character is set
 * aside as a private-use character, so no mark starts or ends inside a code
 * span or on an escaped character: a code span as \uE002 n \uE003 (n its place
 * in a list), an escaped character as U+E100 plus its code. Backslash escapes
 * do not work inside a code span, and an escaped backtick opens none. A code
 * span is one backtick on each side, or two, which lets one backtick inside.
 */
const CODE_OPEN = '\uE002';
const CODE_CLOSE = '\uE003';
const ESCAPED = 0xe100;
/** The characters set aside, removed from the text first: no text can forge one. */
const SET_ASIDE = /[\uE002\uE003\uE121-\uE17E]/g;
/** An escape (a backslash and an ASCII punctuation character) or a code span, whichever comes first. */
const ESCAPE_OR_CODE = /\\([!-/:-@[-`{-~])|``[^\n]+?``|`[^`\n]+`/g;
const PUT_BACK = /\uE002(\d+)\uE003|[\uE121-\uE17E]/g;

/*
 * Inline marks, earliest first. A link's text holds no brackets, and its
 * address no spaces and parentheses only in pairs, one deep (a Wikipedia page
 * such as Sales_(accounting)): each part stops at the first character that
 * could start the next match, so the scan stays linear. Bold may hold italics
 * (**a *b* c**): a lone * inside it must close on the same line before the
 * bold does. A bare address starts after no letter or slash and is trimmed of
 * the punctuation that ends a sentence afterwards.
 */
const INLINE =
  /(\uE002\d+\uE003|\*\*(?:[^*\n]|\*[^*\n]+\*)+?\*\*|__[^_\n]+?__|~~(?!\s)[^~\n]+?(?<!\s)~~|!?\[[^[\]\n]+\]\((?:[^()\s]|\([^()\s]*\))+\)|<https?:\/\/[^\s<>]+>|(?<![\w/])https?:\/\/[^\s<>\uE002\uE003]+|\*(?![\s*])[^*\n]+?(?<!\s)\*|(?<![\w])_(?!\s)[^_\n]+?(?<!\s)_(?![\w]))/g;

/** Punctuation that ends a sentence after a bare address rather than belonging to it. */
const TRAILING = /[.,:;!?'"*_~]/;

/** A bare address without the punctuation after it, and without a closing parenthesis it did not open. */
function trimAddress(token: string): string {
  const opened = token.split('(').length - 1;
  let closed = token.split(')').length - 1;
  let end = token.length;
  for (;;) {
    const ch = token[end - 1]!;
    if (TRAILING.test(ch)) end--;
    else if (ch === ')' && closed > opened) {
      end--;
      closed--;
    } else return token.slice(0, end);
  }
}

/** A code span's text: between its backticks, less one space at each end when both have one (`` `a` `` is `a`). */
function codeText(raw: string): string {
  const ticks = raw.startsWith('``') ? 2 : 1;
  const inner = raw.slice(ticks, -ticks);
  return inner.length > 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim() ? inner.slice(1, -1) : inner;
}

/** Bold, italic, strikethrough, inline code, links and web addresses inside a line. */
export function parseInline(text: string): MdSpan[] {
  const code: string[] = [];
  const masked = text
    .replace(SET_ASIDE, '')
    .replace(ESCAPE_OR_CODE, (token, escaped: string | undefined) => (escaped === undefined ? `${CODE_OPEN}${code.push(token) - 1}${CODE_CLOSE}` : String.fromCharCode(ESCAPED + escaped.charCodeAt(0))));
  /** What was set aside, put back: as written, for words read again for marks; or as shown, with escapes done. */
  const back = (s: string, shown: boolean) =>
    s.replace(PUT_BACK, (m, at: string | undefined) => (at !== undefined ? (code[Number(at)] ?? '') : (shown ? '' : '\\') + String.fromCharCode(m.charCodeAt(0) - ESCAPED)));
  const out: MdSpan[] = [];
  /** Text, joined to the text before it: what follows an address it did not take, then the rest of the line. */
  const plain = (s: string) => {
    if (!s) return;
    const before = out.at(-1);
    if (before?.kind === 'text') before.text += back(s, true);
    else out.push({ kind: 'text', text: back(s, true) });
  };
  let last = 0;
  for (const m of masked.matchAll(INLINE)) {
    const token = m[0];
    plain(masked.slice(last, m.index));
    last = m.index + token.length;
    if (token.startsWith(CODE_OPEN)) out.push({ kind: 'code', text: codeText(code[Number(token.slice(1, -1))] ?? '') });
    else if (token.startsWith('**') || token.startsWith('__')) out.push({ kind: 'strong', text: back(token.slice(2, -2), false) });
    else if (token.startsWith('~~')) out.push({ kind: 'strike', text: back(token.slice(2, -2), false) });
    else if (token.startsWith('[') || token.startsWith('![')) {
      const image = token.startsWith('!');
      const close = token.indexOf('](');
      out.push({ kind: 'link', text: back(token.slice(image ? 2 : 1, close), false), href: back(token.slice(close + 2, -1), true), ...(image ? { image } : {}) });
    } else if (token.startsWith('<')) {
      const href = back(token.slice(1, -1), true);
      out.push({ kind: 'link', text: href, href, auto: true });
    } else if (token.startsWith('http')) {
      const address = trimAddress(token);
      const href = back(address, true);
      out.push({ kind: 'link', text: href, href, auto: true });
      plain(token.slice(address.length));
    } else out.push({ kind: 'em', text: back(token.slice(1, -1), false) });
  }
  plain(masked.slice(last));
  return out;
}

/** A link's address when it is a web page (http or https), to open in a new tab; null for anything else (javascript:, data:, mailto:…). */
export function webAddress(href: string): string | null {
  if (!/^https?:\/\//i.test(href)) return null;
  try {
    const url = new URL(href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** A span's words without its marks: what an outline or a search shows of a heading. */
export function plainText(text: string): string {
  return parseInline(text)
    .map((s) => (s.kind === 'text' || s.kind === 'code' || (s.kind === 'link' && s.auto) ? s.text : plainText(s.text)))
    .join('');
}
