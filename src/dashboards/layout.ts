import { parseMarkup } from '../markup.js';
import { isTag, isText, type ChildNode, type Element } from 'domhandler';
import { WIDTHS } from '../shared/template.js';
import type { LayoutBlock } from '../shared/api/dashboards.js';
export type { LayoutBlock } from '../shared/api/dashboards.js';

/**
 * The shape of a page, for a template's picture in the gallery: its blocks in
 * order, with their width and what each one mostly shows. Read from the markup
 * alone: no data, no text from data, so it can be shown to anyone the template
 * is offered to, in this team or another.
 */

export type LayoutKind = 'figures' | 'chart' | 'table' | 'text';

/** At most this many blocks are drawn: a template's picture is a thumbnail. */
const MAX_BLOCKS = 24;

/** What a component mostly shows, as its manifest says (PluginRegistry.componentKind); a chart when it does not say. */
export type ComponentKinds = (tag: string) => 'figures' | 'table' | 'chart' | undefined;

/** What an element shows, if it says: a component's kind, a table, a row of key figures. */
function kindOfElement(el: Element, kinds: ComponentKinds): LayoutKind | null {
  const tag = el.name;
  const classes = ` ${el.attribs['class'] ?? ''} `;
  if (tag.startsWith('pt-')) return kinds(tag) ?? 'chart';
  if (classes.includes(' kpis ') || classes.includes(' kpi ')) return 'figures';
  if (tag === 'table') return 'table';
  return null;
}

/** The first thing in a block that says what it shows, in document order; text otherwise. */
function kindOf(block: Element, kinds: ComponentKinds): LayoutKind {
  const stack: ChildNode[] = [...block.children].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (!isTag(node)) continue;
    const kind = kindOfElement(node, kinds);
    if (kind) return kind;
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return 'text';
}

/** A heading's words, without the values bindings put in them. */
function textOf(el: Element): string {
  const parts: string[] = [];
  const stack: ChildNode[] = [el];
  while (stack.length) {
    const node = stack.pop()!;
    if (isText(node)) parts.push(node.data);
    else if (isTag(node)) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return parts.join('').replace(/\{\{[^}]*\}\}/g, '').replace(/\s+/g, ' ').trim();
}

function headingOf(block: Element): string {
  const stack: ChildNode[] = [...block.children].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (!isTag(node)) continue;
    if (/^h[1-4]$/.test(node.name)) return textOf(node);
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return '';
}

/** The blocks of a page (of its first tab, when it has tabs), as the gallery draws them. */
export function layoutOf(html: string, tabs: readonly { id: string }[] | undefined, kinds: ComponentKinds): LayoutBlock[] {
  const dom = parseMarkup(html, { lowerCaseTags: true, lowerCaseAttributeNames: true });
  const first = tabs?.[0]?.id;
  const out: LayoutBlock[] = [];
  for (const node of dom.children) {
    if (!isTag(node) || node.name !== 'section' || node.attribs['data-block'] === undefined) continue;
    if (first !== undefined && node.attribs['data-tab'] !== first) continue;
    const width = node.attribs['data-width'];
    const name = node.attribs['data-block'].trim();
    out.push({
      label: (headingOf(node) || name).slice(0, 60),
      width: width && Object.hasOwn(WIDTHS, width) ? (width as keyof typeof WIDTHS) : 'full',
      kind: kindOf(node, kinds),
    });
    if (out.length === MAX_BLOCKS) break;
  }
  return out;
}
