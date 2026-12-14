import { Fragment, memo, useMemo, type ReactNode } from 'react';
import { ExternalLink, Image, Square, SquareCheck } from 'lucide-react';
import { parseInline, parseMarkdown, webAddress, type MdBlock, type MdSpan } from '../../src/shared/markdown';
import { formatOf } from './guideReader';
import { t } from './i18n';
import { CopyButton, Icon } from './ui';

/**
 * Markdown drawn as elements, never as HTML: the assistant's answers in the
 * chat and the wizard, and the files of a guide. The parser is
 * src/shared/markdown.ts; this is its only drawer, so a fix or a new mark
 * reaches every place at once.
 */

export type LinkSpan = Extract<MdSpan, { kind: 'link' }>;
export type HeadingBlock = Extract<MdBlock, { kind: 'heading' }>;

/** What a page draws its own way: links and code that name its files, a heading's anchor. */
export interface MarkdownHooks {
  /** A link, from its words already drawn; undefined draws it as usual (a web page opens in a new tab, any other address is only its words). */
  link?: (span: LinkSpan, words: ReactNode) => ReactNode | undefined;
  /** Inline code, from its element; the element itself when nothing else. */
  code?: (text: string, element: ReactNode) => ReactNode;
  /** A heading's id and what follows its words (an anchor link). */
  heading?: (block: HeadingBlock) => { id?: string | undefined; after?: ReactNode };
}

type Variant = 'chat' | 'document';

interface Drawing {
  variant: Variant;
  /** The level a # heading is drawn at: one under the heading of the page or panel the text is in. */
  base: number;
  hooks: MarkdownHooks;
}

export interface MarkdownProps {
  text?: string;
  blocks?: MdBlock[];
  /**
   * chat: compact, a line break inside a paragraph kept; document: lines of a paragraph run on (as Markdown says), and
   * every element that starts a line of the file says which (data-line), so a reader can go to a line.
   */
  variant: Variant;
  /** The level a # heading is drawn at; the default is one under a panel's own heading (3) in the chat, under a page's (2) in a document. */
  headingBase?: number;
  hooks?: MarkdownHooks;
  /** The text is still being written: a mark it has opened at its end and not closed yet waits instead of showing raw. */
  streaming?: boolean;
}

const NO_HOOKS: MarkdownHooks = {};

/** The text or blocks, drawn; parsed again only when the text changes. */
export const Markdown = memo(function Markdown(props: MarkdownProps) {
  const { text, streaming } = props;
  const parsed = useMemo(() => (text === undefined ? null : parseMarkdown(streaming ? settled(text) : text)), [text, streaming]);
  const drawing: Drawing = { variant: props.variant, base: props.headingBase ?? (props.variant === 'chat' ? 3 : 2), hooks: props.hooks ?? NO_HOOKS };
  return <Blocks blocks={props.blocks ?? parsed ?? []} drawing={drawing} />;
});

/** Bold, italic, code and links in a line. Inside a link's words (linked false), nothing links again. */
export function Inline({ text, drawing, linked = true }: { text: string; drawing: Drawing; linked?: boolean }) {
  return (
    <>
      {parseInline(text).map((span, i) => (
        <Span key={i} span={span} drawing={drawing} linked={linked} />
      ))}
    </>
  );
}

function Span({ span, drawing, linked }: { span: MdSpan; drawing: Drawing; linked: boolean }) {
  const doc = drawing.variant === 'document';
  switch (span.kind) {
    case 'text':
      return <>{span.text}</>;
    case 'strong':
      return (
        <strong>
          <Inline text={span.text} drawing={drawing} linked={linked} />
        </strong>
      );
    case 'em':
      return (
        <em>
          <Inline text={span.text} drawing={drawing} linked={linked} />
        </em>
      );
    case 'strike':
      return (
        <del>
          <Inline text={span.text} drawing={drawing} linked={linked} />
        </del>
      );
    case 'code': {
      const element = <code className={doc ? 'md-inline-code' : undefined}>{span.text}</code>;
      return <>{linked && drawing.hooks.code ? drawing.hooks.code(span.text, element) : element}</>;
    }
    case 'link': {
      const words = span.auto ? (
        // An address written on its own: its words are the address, marks and all.
        <>{span.text}</>
      ) : (
        <>
          {span.image && <Icon icon={Image} className="md-link-ico" />}
          <Inline text={span.text} drawing={drawing} linked={false} />
        </>
      );
      // Inside a link's words, an address is only words: a link never holds another.
      if (!linked) return words;
      const own = drawing.hooks.link ? drawing.hooks.link(span, words) : undefined;
      if (own !== undefined) return <>{own}</>;
      // Only a web page opens, in a new tab; any other address (javascript:, data:…) is just its words.
      const href = webAddress(span.href);
      if (!href) return words;
      // Where it goes, on hover: a link's words can say one place and go to another.
      const host = new URL(href).host;
      return (
        <a className={doc ? 'md-link' : undefined} href={href} target="_blank" rel="noopener noreferrer" title={host}>
          {words}
          {doc && <Icon icon={ExternalLink} className="md-link-ico" />}
        </a>
      );
    }
  }
}

/** A paragraph's or list item's lines: kept apart in the chat, run on in a document. */
function Lines({ text, drawing }: { text: string; drawing: Drawing }) {
  if (drawing.variant === 'document') return <Inline text={text.replace(/\n/g, ' ')} drawing={drawing} />;
  return (
    <>
      {text.split('\n').map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          <Inline text={line} drawing={drawing} />
        </Fragment>
      ))}
    </>
  );
}

function Blocks({ blocks, drawing }: { blocks: MdBlock[]; drawing: Drawing }) {
  return (
    <>
      {blocks.map((b, i) => (
        <Block key={i} block={b} drawing={drawing} />
      ))}
    </>
  );
}

function Block({ block: b, drawing }: { block: MdBlock; drawing: Drawing }) {
  const doc = drawing.variant === 'document';
  // The line of the file a block starts on, for a reader to go to: in a document only.
  const at = (line: number) => (doc ? { 'data-line': line } : {});
  switch (b.kind) {
    case 'heading': {
      const own = drawing.hooks.heading?.(b);
      const Tag = `h${Math.min(b.level + drawing.base - 1, 6)}` as 'h2';
      return (
        <Tag id={own?.id} className={doc ? `md-h md-h${b.level}` : 'chat-heading'} {...at(b.line)}>
          <Inline text={b.text} drawing={drawing} />
          {own?.after}
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p {...at(b.line)}>
          <Lines text={b.lines.join('\n')} drawing={drawing} />
        </p>
      );
    case 'list': {
      const items = b.items.map((item, j) => (
        <li key={j} className={item.checked === undefined ? undefined : 'md-task'} {...at(item.line)}>
          {item.checked !== undefined && <TaskMark done={item.checked} />}
          <Lines text={item.text} drawing={drawing} />
          {item.children.length > 0 && <Blocks blocks={item.children} drawing={drawing} />}
        </li>
      ));
      return b.ordered ? (
        <ol start={b.start} {...at(b.line)}>
          {items}
        </ol>
      ) : (
        <ul {...at(b.line)}>{items}</ul>
      );
    }
    case 'table':
      // Focusable, so a keyboard scrolls a table wider than its place.
      return (
        <div className={doc ? 'md-table-wrap' : 'chat-table-wrap'} {...at(b.line)} tabIndex={0} role="region" aria-label={t('markdown.table')}>
          <table className={doc ? 'md-table' : 'chat-table'}>
            <thead>
              <tr>
                {b.head.map((h, j) => (
                  <th key={j} className={b.align[j] === 'right' ? 'num' : undefined} style={{ textAlign: b.align[j] ?? 'left' }}>
                    <Inline text={h} drawing={drawing} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                // The head and the line under it come first: row r is on line + 2 + r.
                <tr key={r} {...at(b.line + 2 + r)}>
                  {b.head.map((_h, j) => (
                    <td key={j} className={b.align[j] === 'right' ? 'num' : undefined} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>
                      <Inline text={row[j] ?? ''} drawing={drawing} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'code':
      return <CodeBlock block={b} doc={doc} />;
    case 'quote':
      return (
        <blockquote className={doc ? 'md-quote' : 'chat-quote'} {...at(b.line)}>
          <Blocks blocks={b.blocks} drawing={drawing} />
        </blockquote>
      );
    case 'rule':
      return <hr className={doc ? 'md-rule' : 'chat-rule'} {...at(b.line)} />;
  }
}

/** A task item's box, ticked when done: a mark to read, not a box to tick (the text is the assistant's or the file's). */
function TaskMark({ done }: { done: boolean }) {
  return (
    <span className={done ? 'md-task-mark is-done' : 'md-task-mark'}>
      <Icon icon={done ? SquareCheck : Square} />
      <span className="sr-only">{t(done ? 'markdown.taskDone' : 'markdown.taskOpen')}</span>
    </span>
  );
}

/** A fenced code block: its language, a copy button, and its lines (in a document, each with the line of the file it is on). */
function CodeBlock({ block, doc }: { block: Extract<MdBlock, { kind: 'code' }>; doc: boolean }) {
  const lines = block.text.split('\n');
  const language = block.lang ? formatOf(`x.${block.lang}`) || block.lang : '';
  return (
    // copy-host: where copying by hand selects the code, when the browser does not let the button copy.
    <figure className="md-code copy-host" {...(doc ? { 'data-line': block.line } : {})}>
      <figcaption className="md-code-head">
        <span className="md-code-lang">{language}</span>
        <CopyButton text={block.text} icon className="btn btn-small btn-ghost md-code-copy" />
      </figcaption>
      <pre tabIndex={0}>
        <code>
          {lines.map((line, k) => (
            <span key={k} className="code-line" {...(doc ? { 'data-line': block.line + 1 + k } : {})}>
              {line}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}

/**
 * Text still being written, with a mark its last line opened and has not closed taken off from that mark on: **bol,
 * `cod, *ita, ~~stru, [words](addr show once they close, not as marks first. Inside an open code fence nothing is taken.
 */
export function settled(text: string): string {
  const cut = text.lastIndexOf('\n') + 1;
  const head = text.slice(0, cut);
  const line = text.slice(cut);
  // An open fence, or one being opened: what follows is code, shown as it comes.
  if ((head.match(/^\s{0,3}(```|~~~)/gm)?.length ?? 0) % 2 === 1 || /^\s{0,3}(```|~~~)/.test(line)) return text;
  // A list item's or quote's own mark at the start is not emphasis.
  const lead = /^\s*(?:[-*+]|\d+[.)]|>)\s+/.exec(line)?.[0] ?? '';
  let rest = line.slice(lead.length);
  // An inline code span not closed, from its backtick on; marks inside a code span are its letters.
  if ((rest.split('`').length - 1) % 2 === 1) rest = rest.slice(0, rest.lastIndexOf('`'));
  else if (!rest.includes('`')) rest = openEmphasis(rest);
  return head + lead + openLink(rest);
}

/** The line up to bold, italic or strikethrough it opened and has not closed. An opening mark is followed by a letter: 2 * 3 opens nothing. */
function openEmphasis(line: string): string {
  let s = line;
  for (const mark of ['**', '~~', '*'] as const) {
    // Where this mark is; a lone * is not half of a **.
    const at: number[] = [];
    for (let i = 0; i < s.length; i++) {
      if (mark === '~~') {
        if (s.startsWith('~~', i)) at.push(i++);
      } else if (s.startsWith('**', i)) {
        if (mark === '**') at.push(i);
        i++;
      } else if (s[i] === '*' && mark === '*') at.push(i);
    }
    const last = at.at(-1);
    if (at.length % 2 === 1 && last !== undefined && /\S/.test(s[last + mark.length] ?? '')) s = s.slice(0, last);
  }
  return s;
}

/** The line up to a link whose words or address are still open: [wor, [words](addr. */
function openLink(line: string): string {
  const open = line.lastIndexOf('[');
  if (open < 0) return line;
  const tail = line.slice(open);
  if (!/^\[[^\]]*$/.test(tail) && !/^\[[^\]]*\]\([^)]*$/.test(tail)) return line;
  return line.slice(0, open > 0 && line[open - 1] === '!' ? open - 1 : open);
}
