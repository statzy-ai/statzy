import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, type LucideIcon } from 'lucide-react';
import { useEscapeLayer } from './layers';
import { Link } from './router';
import { Icon, MENU_ITEMS, moveInMenu, Popover } from './ui';

/**
 * Menus drawn from a list of what they hold: a button's (Menu, on Popover) and one opened where the person
 * right-clicked or pressed the menu key (ContextMenu). Both keep the menu pattern's keys (moveInMenu) and close
 * with Escape as the top-most layer. A menu that holds more than items (a card, a field, groups of choices) is a
 * Popover with role="menu" and its own children.
 */

/** Something to do: it closes the menu, then runs. `checked` makes it one choice of several (menuitemradio). */
export interface MenuAction {
  id: string;
  label: ReactNode;
  icon?: LucideIcon | undefined;
  /** After the label: a count, a shortcut, a word saying a source was cut. */
  hint?: ReactNode;
  title?: string | undefined;
  disabled?: boolean | undefined;
  danger?: boolean | undefined;
  checked?: boolean | undefined;
  /** Its own class besides menu-item (more-narrow, sub). */
  className?: string | undefined;
  onSelect: () => void;
}

/** A page to go to: a link, which opens in a new tab like any other. */
export interface MenuLink {
  id: string;
  label: ReactNode;
  icon?: LucideIcon | undefined;
  href: string;
}

export type MenuEntry =
  | MenuAction
  | MenuLink
  | { id: string; separator: true }
  /** Names the items under it. */
  | { id: string; heading: ReactNode; icon?: LucideIcon | undefined }
  /** A line of explanation, not an item. */
  | { id: string; note: ReactNode };

/** Leaves out the entries not given (false, null, undefined), so a list can say `can && { … }`. */
export function entries(list: (MenuEntry | false | null | undefined)[]): MenuEntry[] {
  return list.filter((x): x is MenuEntry => Boolean(x));
}

/** The entries drawn as a menu's children; `close` runs before an action and when a link is followed. */
export function MenuItems({ items, close }: { items: MenuEntry[]; close: () => void }) {
  return items.map((e) => {
    if ('separator' in e) return <hr key={e.id} className="menu-sep" />;
    if ('heading' in e)
      return (
        <p key={e.id} className="menu-label">
          {e.icon && <Icon icon={e.icon} />}
          {e.heading}
        </p>
      );
    if ('note' in e)
      return (
        <p key={e.id} className="menu-note">
          {e.note}
        </p>
      );
    if ('href' in e)
      return (
        <Link key={e.id} href={e.href} role="menuitem" className="menu-item" onClick={() => close()}>
          {e.icon && <Icon icon={e.icon} />}
          <span className="ellipsis">{e.label}</span>
        </Link>
      );
    return (
      <button
        key={e.id}
        type="button"
        role={e.checked === undefined ? 'menuitem' : 'menuitemradio'}
        aria-checked={e.checked}
        className={['menu-item', e.danger && 'danger', e.className].filter(Boolean).join(' ')}
        disabled={e.disabled}
        title={e.title}
        onClick={() => {
          close();
          e.onSelect();
        }}
      >
        {e.icon && <Icon icon={e.icon} />}
        <span className="ellipsis">{e.label}</span>
        {e.hint}
        {e.checked && <Icon icon={Check} className="menu-check" />}
      </button>
    );
  });
}

/**
 * A button that opens a menu of these entries. `items` may be a function: it is read when the menu opens.
 */
export function Menu({
  items,
  ...button
}: {
  label: ReactNode;
  title?: string;
  ariaLabel?: string | null;
  className?: string;
  align?: 'start' | 'end';
  panelClass?: string;
  disabled?: boolean;
  items: MenuEntry[] | (() => MenuEntry[]);
}) {
  return <Popover {...button}>{(close) => <MenuItems items={typeof items === 'function' ? items() : items} close={close} />}</Popover>;
}

/** The room a menu keeps from the window's edges. */
const EDGE = 8;

/**
 * A menu where the person right-clicked, or for what has the focus when they pressed the menu key or Shift+F10:
 * over everything, inside the window, the keyboard on its first item. Escape, Tab, a click outside it, another
 * window or a new window size close it; Escape and Tab give the focus back (`back`), and so does picking an item,
 * after it ran.
 */
export function ContextMenu({
  at,
  label,
  items,
  onClose,
  back,
}: {
  at: { x: number; y: number };
  label: string;
  items: MenuEntry[];
  onClose: () => void;
  /** Where the focus goes when the menu closes: what it was opened for. */
  back: () => HTMLElement | null;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: at.x, top: at.y });
  const latest = useRef({ onClose, back });
  useEffect(() => {
    latest.current = { onClose, back };
  });

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPlace({
      left: Math.max(EDGE, Math.min(at.x, window.innerWidth - r.width - EDGE)),
      top: Math.max(EDGE, Math.min(at.y, window.innerHeight - r.height - EDGE)),
    });
    el.querySelector<HTMLElement>(MENU_ITEMS)?.focus();
  }, [at.x, at.y]);

  useEscapeLayer(true, () => {
    latest.current.onClose();
    latest.current.back()?.focus();
  });
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) latest.current.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      latest.current.onClose();
      latest.current.back()?.focus();
    };
    const away = () => latest.current.onClose();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', away);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', away);
      window.removeEventListener('resize', away);
    };
  }, []);

  const close = () => {
    onClose();
    // After the item ran: what it was for may be gone (a tab closed), so it is asked again then.
    requestAnimationFrame(() => latest.current.back()?.focus());
  };
  return createPortal(
    <div
      ref={panel}
      className="menu context-menu"
      role="menu"
      aria-label={label}
      style={place}
      onKeyDown={(e) => moveInMenu(e, Array.from(panel.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? []))}
    >
      <MenuItems items={items} close={close} />
    </div>,
    document.body,
  );
}
