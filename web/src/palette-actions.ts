import { useEffect, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useTabActive } from './tabs';

/**
 * What the page on screen lets the search (Ctrl+K) do: the actions of its own
 * menus, offered by their names. Only actions a menu or a button of the page
 * already has go here, from the same list that draws them, so the two agree.
 */
export interface PaletteAction {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Other words it is found by. */
  keywords?: string;
  /** Waits for something running, as its menu item does: not offered meanwhile. */
  disabled?: boolean;
  run: () => void;
}

let owner: object | null = null;
let actions: PaletteAction[] = [];

/** The actions of the page on screen, when the search opens. */
export const pageActions = (): PaletteAction[] => actions.filter((a) => !a.disabled);

/**
 * Offers the page's actions to the search while the page is the one on screen
 * (a page kept behind another tab offers none). Called on every render, so the
 * actions it holds are always the page's latest.
 */
export function usePaletteActions(list: PaletteAction[]): void {
  const active = useTabActive();
  const me = useRef<object>({});
  useEffect(() => {
    if (!active) return;
    owner = me.current;
    actions = list;
  });
  useEffect(() => {
    if (!active) return;
    const mine = me.current;
    return () => {
      if (owner !== mine) return;
      owner = null;
      actions = [];
    };
  }, [active]);
}

/** The same, for a page that knows its actions only once it has loaded: it draws nothing. */
export function PaletteActions({ actions: list }: { actions: PaletteAction[] }): null {
  usePaletteActions(list);
  return null;
}
