import { Fragment, useEffect, useRef } from 'react';
import { BookOpen, Database, LayoutDashboard, Star, type LucideIcon } from 'lucide-react';
import { MAX_MENTIONS } from '../../../../src/shared/chat';
import type { Mention, Mentionables, SavedQuestion } from '../../api/chat';
import { t } from '../../i18n';
import { Icon } from '../../ui';

/**
 * The chat box's menu (CHAT-12): typing @ offers the team's datasets,
 * dashboards and guides to name; a / at the start of the box offers commands
 * and the person's saved questions. The list opens above the box, which keeps
 * the focus and the caret: the arrows move in the list, Enter or Tab picks,
 * Escape closes it.
 */

/** Options of one kind the menu shows at most: typing more finds the others. */
const PER_GROUP = 5;

/** One line of the menu. */
export interface MenuOption {
  id: string;
  /** The heading it goes under. */
  group: string;
  icon: LucideIcon;
  label: string;
  hint?: string | undefined;
  /** What goes in the box in place of what was typed (nothing, for a command that does something). */
  insert: string;
  /** What it names, for a mention. */
  mention?: Mention | undefined;
  /** What a command does, in place of writing in the box. */
  run?: (() => void) | undefined;
  /** The kind of conversation a saved question was asked in: a new conversation starts as one. */
  mode?: SavedQuestion['mode'] | undefined;
}

/** What was typed at the caret that opens the menu: @ at the start of a word, or / at the start of the box, and what follows it. */
export interface MenuTrigger {
  char: '@' | '/';
  /** Where the @ or the / is. */
  start: number;
  query: string;
}

/** A command of the / menu: something the panel does, or words to start a request with. */
export interface Command {
  name: string;
  icon: LucideIcon;
  hint: string;
  run?: (() => void) | undefined;
  insert?: string | undefined;
}

/** The word being typed at the caret, when it starts with @ (an address like ana@example.com does not), or the box so far when it is a / and a word. */
export function menuTrigger(text: string, caret: number): MenuTrigger | null {
  const before = text.slice(0, caret);
  const slash = /^\/([a-z]*)$/i.exec(before);
  if (slash) return { char: '/', start: 0, query: slash[1]!.toLowerCase() };
  const m = /(?:^|\s)@([a-z0-9_-]*)$/i.exec(before);
  if (!m) return null;
  return { char: '@', start: caret - m[1]!.length - 1, query: m[1]!.toLowerCase() };
}

/**
 * How well something matches what was typed, best first: a name (or a
 * dashboard's title) that starts with it, one that has it, then a description
 * that has it; null when nothing does.
 */
function rank(query: string, names: string[], descriptions: string[] = []): number | null {
  if (!query) return 1;
  let best: number | null = null;
  for (const name of names) {
    const at = name.toLowerCase().indexOf(query);
    if (at === 0) return 0;
    if (at > 0) best = 1;
  }
  return best ?? (descriptions.some((d) => d.toLowerCase().includes(query)) ? 2 : null);
}

const brief = (s: string, max = 80) => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** What the team has that matches what was typed after @, a few of each kind: certified datasets first. */
export function mentionOptions(known: Mentionables, query: string): MenuOption[] {
  const pick = <T,>(items: T[], score: (item: T) => number | null, extra: (item: T) => number = () => 0) =>
    items
      .map((item, i) => ({ item, i, s: score(item) }))
      .filter((x): x is { item: T; i: number; s: number } => x.s !== null)
      .sort((a, b) => a.s - b.s || extra(a.item) - extra(b.item) || a.i - b.i)
      .slice(0, PER_GROUP)
      .map((x) => x.item);
  const datasets = pick(known.datasets, (d) => rank(query, [d.name], [d.description]), (d) => (d.certified ? 0 : 1)).map<MenuOption>((d) => ({
    id: `dataset:${d.name}`,
    group: t('chat.mention.datasets'),
    icon: Database,
    label: d.name,
    hint: d.certified ? [t('chat.mention.certified'), brief(d.description, 60)].filter(Boolean).join(' · ') : brief(d.description) || undefined,
    insert: `@${d.name} `,
    mention: { kind: 'dataset', name: d.name },
  }));
  const dashboards = pick(known.dashboards, (d) => rank(query, [d.name, d.title])).map<MenuOption>((d) => ({
    id: `dashboard:${d.name}`,
    group: t('chat.mention.dashboards'),
    icon: LayoutDashboard,
    label: d.name,
    hint: d.title,
    insert: `@${d.name} `,
    mention: { kind: 'dashboard', name: d.name },
  }));
  const guides = pick(known.guides, (g) => rank(query, [g.name], [g.description])).map<MenuOption>((g) => ({
    id: `guide:${g.name}`,
    group: t('chat.mention.guides'),
    icon: BookOpen,
    label: g.name,
    hint: brief(g.description) || undefined,
    insert: `@${g.name} `,
    mention: { kind: 'guide', name: g.name },
  }));
  return [...datasets, ...dashboards, ...guides];
}

/** The / menu: the commands that match what was typed after it, then the person's saved questions that have it. */
export function commandOptions(commands: Command[], saved: SavedQuestion[], query: string): MenuOption[] {
  // Commands whose name starts with what was typed first, then those whose description has a word that does.
  const score = (c: Command) => (c.name.startsWith(query) ? 0 : c.hint.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(query)) ? 1 : null);
  const found = commands
    .map((c) => ({ c, s: score(c) }))
    .filter((x): x is { c: Command; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s)
    .map(({ c }) => c)
    .map<MenuOption>((c) => ({ id: `command:${c.name}`, group: t('chat.cmd.group'), icon: c.icon, label: `/${c.name}`, hint: c.hint, insert: c.insert ?? '', run: c.run }));
  const questions = saved
    .filter((q) => !query || q.text.toLowerCase().includes(query))
    .slice(0, PER_GROUP)
    .map<MenuOption>((q) => ({ id: `saved:${q.id}`, group: t('chat.saved.group'), icon: Star, label: brief(q.text, 90), insert: q.text, mode: q.mode }));
  return [...found, ...questions];
}

/**
 * The things a message names: those picked from the menu, then known names
 * typed in full, each while its @name is still in the text, at most
 * MAX_MENTIONS. A name typed by hand that two kinds share is taken as a
 * dataset, then a dashboard, then a guide.
 */
export function mentionsIn(text: string, picked: Mention[], known: Mentionables | null): Mention[] {
  const named = new Set([...text.matchAll(/(?:^|\s)@([a-z0-9][a-z0-9_-]*)/gi)].map((m) => m[1]!.toLowerCase()));
  const out: Mention[] = [];
  const add = (m: Mention) => {
    if (named.has(m.name) && !out.some((x) => x.kind === m.kind && x.name === m.name)) out.push(m);
  };
  for (const m of picked) add(m);
  if (known) {
    for (const name of named) {
      if (out.some((x) => x.name === name)) continue;
      if (known.datasets.some((d) => d.name === name)) add({ kind: 'dataset', name });
      else if (known.dashboards.some((d) => d.name === name)) add({ kind: 'dashboard', name });
      else if (known.guides.some((g) => g.name === name)) add({ kind: 'guide', name });
    }
  }
  return out.slice(0, MAX_MENTIONS);
}

/** The list of options, above the box; the box keeps the focus and points at the option chosen (aria-activedescendant). */
export function ComposerMenu({
  id,
  char,
  options,
  active,
  loading,
  onPick,
  onActive,
}: {
  id: string;
  char: MenuTrigger['char'];
  options: MenuOption[];
  active: number;
  loading: boolean;
  onPick: (option: MenuOption) => void;
  onActive: (index: number) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active, options]);
  let group = '';
  return (
    <ul className="composer-menu" id={id} role="listbox" aria-label={t(char === '/' ? 'chat.cmd.label' : 'chat.mention.label')} ref={list}>
      {options.length === 0 && (
        <li className="composer-menu-empty" role="presentation">
          {t(loading ? 'chat.mention.loading' : char === '/' ? 'chat.cmd.none' : 'chat.mention.none')}
        </li>
      )}
      {options.map((o, i) => {
        const heading = o.group !== group;
        group = o.group;
        return (
          <Fragment key={o.id}>
            {heading && (
              <li className="composer-menu-group" role="presentation">
                {o.group}
              </li>
            )}
            <li
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className="composer-menu-item"
              onMouseMove={() => onActive(i)}
              // Picked before the box loses the focus, so the caret stays where it was.
              onMouseDown={(e) => {
                e.preventDefault();
                onPick(o);
              }}
            >
              <Icon icon={o.icon} />
              <span className="ellipsis">{o.label}</span>
              {o.hint && <span className="composer-menu-hint ellipsis">{o.hint}</span>}
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}
