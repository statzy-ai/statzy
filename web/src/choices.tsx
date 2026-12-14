import type { KeyboardEvent, ReactNode } from 'react';

/**
 * The keyboard of a radio group or a tab list, as ARIA describes them: the
 * group is one stop of Tab (the chosen item, or the first when none is),
 * arrows move to the next item and choose it, Home and End to the first and
 * the last; disabled items are passed over. Each place keeps its own markup:
 * it spreads group() on the container and item(value) on each button.
 */

export type ChoiceKind = 'radio' | 'tab';

export interface Choices<T> {
  /** The container's role, name and keys. */
  group: (label: string) => { role: 'radiogroup' | 'tablist'; 'aria-label': string; onKeyDown: (e: KeyboardEvent<HTMLElement>) => void };
  /** One choice's button. */
  item: (value: T) => {
    type: 'button';
    role: ChoiceKind;
    'aria-checked'?: boolean;
    'aria-selected'?: boolean;
    tabIndex: number;
    disabled?: boolean;
    'data-choice': string;
    onClick: () => void;
  };
}

/**
 * A group of choices among values, value the chosen one (null for none). A tab list moves with left and right only (up
 * and down stay the page's); a radio group with every arrow.
 */
export function useChoices<T extends string | number>(kind: ChoiceKind, value: T | null | undefined, values: readonly T[], onChange: (value: T) => void, disabled?: (value: T) => boolean): Choices<T> {
  const off = (v: T) => disabled?.(v) ?? false;
  // The one stop of Tab: the chosen item, or the first that can be chosen.
  const stop = value !== null && value !== undefined && values.includes(value) && !off(value) ? value : values.find((v) => !off(v));
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    const at = values.findIndex((v) => String(v) === target.dataset['choice']);
    if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const forward = kind === 'tab' ? ['ArrowRight'] : ['ArrowRight', 'ArrowDown'];
    const back = kind === 'tab' ? ['ArrowLeft'] : ['ArrowLeft', 'ArrowUp'];
    const n = values.length;
    let next = -1;
    const from = (start: number, step: number) => {
      for (let k = 0, i = start; k < n; k++, i = (i + step + n) % n) if (!off(values[i]!)) return i;
      return -1;
    };
    if (forward.includes(e.key)) next = from((at + 1) % n, 1);
    else if (back.includes(e.key)) next = from((at - 1 + n) % n, -1);
    else if (e.key === 'Home') next = from(0, 1);
    else if (e.key === 'End') next = from(n - 1, -1);
    if (next < 0) return;
    e.preventDefault();
    const chosen = values[next]!;
    onChange(chosen);
    // The button is there already: only its state changes.
    for (const el of e.currentTarget.querySelectorAll<HTMLElement>('[data-choice]')) {
      if (el.dataset['choice'] === String(chosen)) {
        el.focus();
        break;
      }
    }
  };
  return {
    group: (label) => ({ role: kind === 'radio' ? 'radiogroup' : 'tablist', 'aria-label': label, onKeyDown: move }),
    item: (v) => {
      const isOff = off(v);
      return {
        type: 'button',
        role: kind,
        ...(kind === 'radio' ? { 'aria-checked': v === value } : { 'aria-selected': v === value }),
        tabIndex: v === stop ? 0 : -1,
        ...(isOff ? { disabled: true } : {}),
        'data-choice': String(v),
        onClick: () => onChange(v),
      };
    },
  };
}

/**
 * A group of choices drawn by its place: the container, and each button from item(value), which carries its role,
 * state, Tab stop and click. For groups inside conditional markup, where a hook could not be called.
 */
export function ChoiceGroup<T extends string | number>(props: {
  kind: ChoiceKind;
  label: string;
  className?: string | undefined;
  value: T | null | undefined;
  values: readonly T[];
  onChange: (value: T) => void;
  disabled?: ((value: T) => boolean) | undefined;
  children: (item: Choices<T>['item']) => ReactNode;
}) {
  const choices = useChoices(props.kind, props.value, props.values, props.onChange, props.disabled);
  return (
    <div className={props.className} {...choices.group(props.label)}>
      {props.children(choices.item)}
    </div>
  );
}

/** A segmented radio group: one button per option, with its words. */
export function Segmented<T extends string | number>(props: {
  label: string;
  value: T | null | undefined;
  options: readonly T[];
  text: (option: T) => ReactNode;
  onChange: (option: T) => void;
  className?: string | undefined;
  disabled?: ((option: T) => boolean) | undefined;
}) {
  return (
    <ChoiceGroup kind="radio" className={props.className ?? 'seg'} label={props.label} value={props.value} values={props.options} onChange={props.onChange} disabled={props.disabled}>
      {(item) =>
        props.options.map((o) => (
          <button key={o} {...item(o)}>
            {props.text(o)}
          </button>
        ))
      }
    </ChoiceGroup>
  );
}
