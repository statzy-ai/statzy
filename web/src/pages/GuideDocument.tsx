import { useMemo, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { MdBlock } from '../../../src/shared/markdown';
import { codePath, linkTarget, missingFile, resolveGuidePath, type GuideIndex, type GuideTarget, type OutlineEntry } from '../guideReader';
import { t } from '../i18n';
import { Markdown, type MarkdownHooks } from '../Markdown';
import { Icon } from '../ui';

/**
 * A file of a guide drawn for reading: Markdown through the shared drawer
 * (../Markdown.tsx) with headings that have anchors and text that names
 * another file of the guide linking to it; any other format as code with line
 * numbers. Every element that starts a line of the file says which
 * (data-line), so the reader can go to a line a search found.
 */

export interface DocLinks {
  /** The file the document is: paths in it are relative to it. */
  from: string;
  index: GuideIndex;
  /** The address a file opens at, maybe at a section, for its link (opening it in a new tab works too). */
  urlOf: (path: string, section?: string) => string;
  /** Opens a file of the guide (maybe at a section), or shows a folder in the tree. */
  open: (target: GuideTarget) => void;
  /** Goes to a section of this document, by its anchor ("refunds", "3-returns"). */
  goTo: (anchor: string) => void;
}

/** A plain click: one with a key held, or another button, does what the browser does with a link. */
const plainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** A link to a file or folder of the guide. A folder has no page of its own: it opens in the tree. */
function GuideLink({ target, links, children }: { target: GuideTarget; links: DocLinks; children: ReactNode }) {
  if (target.kind === 'folder') {
    return (
      <button type="button" className="md-link guide-link" title={t('team.guides.reader.showFolder', { folder: `${target.path}/` })} onClick={() => links.open(target)}>
        {children}
      </button>
    );
  }
  return (
    <a
      className="md-link guide-link"
      href={links.urlOf(target.path, target.anchor)}
      onClick={(e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        links.open(target);
      }}
    >
      {children}
    </a>
  );
}

/** Words naming a file the guide does not have, with a sign: the assistant would look for that file too. */
function Missing({ path, children }: { path: string; children: ReactNode }) {
  const why = t('team.guides.reader.missing', { path });
  return (
    <span className="md-link-missing" title={why}>
      <Icon icon={TriangleAlert} className="md-link-ico" />
      {children}
      <span className="sr-only"> ({why})</span>
    </span>
  );
}

/** The guide's own drawing of links, code and headings: files of the guide link to where they open, missing ones are marked. */
function guideHooks(ids: Map<number, OutlineEntry>, links: DocLinks): MarkdownHooks {
  return {
    code(text, element) {
      const target = resolveGuidePath(text, links.from, links.index);
      if (target) {
        return (
          <GuideLink target={target} links={links}>
            {element}
          </GuideLink>
        );
      }
      // A path to a file the guide does not have, named as code: marked as a link to it would be.
      const missing = codePath(text);
      return missing ? <Missing path={missing}>{element}</Missing> : element;
    },
    link(span, words) {
      const target = linkTarget(span, links.from, links.index);
      if (!target) {
        // A file the guide does not have: marked, with its sign, since the assistant would look for it.
        const missing = missingFile(span.href);
        // Unsafe or unknown addresses (javascript:, data:): just the words.
        return missing ? <Missing path={missing}>{words}</Missing> : words;
      }
      // A web page: drawn as any, opening in a new tab.
      if (target.kind === 'web') return undefined;
      if (target.kind === 'anchor') {
        return (
          <a
            className="md-link"
            href={links.urlOf(links.from, target.anchor)}
            onClick={(e) => {
              if (!plainClick(e)) return;
              e.preventDefault();
              links.goTo(target.anchor);
            }}
          >
            {words}
          </a>
        );
      }
      return (
        <GuideLink target={target} links={links}>
          {words}
        </GuideLink>
      );
    },
    heading(block) {
      const entry = ids.get(block.line);
      if (!entry) return {};
      return {
        id: entry.id,
        after: (
          <a
            className="md-anchor"
            href={links.urlOf(links.from, entry.id.slice(3))}
            aria-label={t('team.guides.reader.anchor', { section: entry.text })}
            onClick={(e) => {
              e.preventDefault();
              links.goTo(entry.id.slice(3));
            }}
          >
            #
          </a>
        ),
      };
    },
  };
}

/** The blocks of a Markdown document. ids gives each heading's anchor, by the line it is on. */
export function MarkdownBody({ blocks, ids, links }: { blocks: MdBlock[]; ids: Map<number, OutlineEntry>; links: DocLinks }) {
  const hooks = useMemo(() => guideHooks(ids, links), [ids, links]);
  return <Markdown blocks={blocks} variant="document" hooks={hooks} />;
}

/** A file that is not Markdown (SQL, a script, data, plain text): its lines, numbered. */
export function CodeDocument({ text, path }: { text: string; path: string }) {
  const lines = text.split('\n');
  return (
    <div className="code-view" role="region" aria-label={path} tabIndex={0}>
      <pre style={{ '--ln': `${String(lines.length).length}ch` } as CSSProperties}>
        <code>
          {lines.map((line, i) => (
            <span key={i} className="code-line numbered" data-line={i + 1}>
              <span className="code-ln" aria-hidden="true">
                {i + 1}
              </span>
              {line}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

/** The element a line of the document is drawn in: the last one, in order, that starts on that line or before it. */
export function lineElement(root: HTMLElement, line: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  // In document order the lines never go down (a block comes before what is inside it), so the search stops early.
  for (const el of root.querySelectorAll<HTMLElement>('[data-line]')) {
    if (Number(el.dataset['line']) > line) break;
    best = el;
  }
  return best;
}
