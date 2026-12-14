import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';

/**
 * A text box that suggests options in a list beside it (the combobox of
 * WAI-ARIA, with a listbox): the command palette, @ and / in the chat, @ in a
 * comment. The box keeps the focus and the caret and points at one option
 * (aria-activedescendant). The arrow keys move it, round from the last to the
 * first, and so does the pointer; Enter picks it, and Tab too where asked; a
 * click picks one without taking the focus from the box. Closing the list
 * (Escape, a click elsewhere) is each box's own, since each closes it its own
 * way.
 *
 * An <input> says it is a combobox and whether its list is open. A <textarea>
 * may not take that role (HTML gives it none), so it stays a text box that
 * points at its list.
 */

export interface SuggestionsOptions<T> {
  /** Whether the list is shown. */
  open: boolean;
  onPick: (option: T, index: number) => void;
  /** What was typed: when it changes, the box points at the first option again. */
  query: unknown;
  /** Tab picks too, besides Enter: for a name being typed, as in most editors. */
  tab?: boolean;
  /** The box is an <input> (a combobox), not a <textarea>. */
  input?: boolean;
}

export interface Suggestions {
  /** The option the box points at; -1 when the list is closed or empty. */
  active: number;
  setActive: (index: number) => void;
  /** The list's keys while it is open: true when the key was one (the box does nothing else with it then). */
  onKeyDown: (e: KeyboardEvent) => boolean;
  /** For the text box. */
  box: {
    'aria-autocomplete': 'list';
    'aria-controls': string | undefined;
    'aria-activedescendant': string | undefined;
    role?: 'combobox';
    'aria-expanded'?: boolean;
  };
  /** For the list. */
  list: { id: string; role: 'listbox'; ref: RefObject<HTMLUListElement | null> };
  /** For the option at index. */
  option: (index: number) => {
    id: string;
    role: 'option';
    'aria-selected': boolean;
    onMouseMove: () => void;
    onMouseDown: (e: MouseEvent) => void;
    onClick: () => void;
  };
}

export function useSuggestions<T>(options: readonly T[], { open, onPick, query, tab = false, input = false }: SuggestionsOptions<T>): Suggestions {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  // The index goes with the query it was set for: a new query starts at the first option, in the same drawing.
  const [state, setState] = useState({ at: 0, query });
  const at = Object.is(state.query, query) ? state.at : 0;
  const active = open && options.length ? Math.min(at, options.length - 1) : -1;
  const setActive = (index: number) => setState({ at: index, query });
  const optionId = (index: number) => `${id}-option-${index}`;
  const pick = (index: number) => {
    const option = options[index];
    if (option !== undefined) onPick(option, index);
  };

  // The option pointed at stays in sight in a list that scrolls.
  useEffect(() => {
    if (active >= 0) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active, options]);

  return {
    active,
    setActive,
    onKeyDown(e) {
      // While a word is being composed (an input method), its keys are the composition's.
      if (active < 0 || e.nativeEvent.isComposing) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setActive((active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
      // With Shift, Ctrl or another key held, Enter and Tab keep their own meaning (a new line, sending, going back).
      else if ((e.key === 'Enter' || (tab && e.key === 'Tab')) && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) pick(active);
      else return false;
      e.preventDefault();
      return true;
    },
    box: {
      'aria-autocomplete': 'list',
      'aria-controls': open ? id : undefined,
      'aria-activedescendant': active >= 0 ? optionId(active) : undefined,
      ...(input ? { role: 'combobox' as const, 'aria-expanded': open } : {}),
    },
    list: { id, role: 'listbox', ref: list },
    option: (index) => ({
      id: optionId(index),
      role: 'option',
      'aria-selected': index === active,
      onMouseMove: () => {
        if (index !== active) setActive(index);
      },
      // The box keeps the focus, and the caret where it was; the click then picks.
      onMouseDown: (e) => e.preventDefault(),
      onClick: () => pick(index),
    }),
  };
}
