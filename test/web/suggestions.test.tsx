import { describe, expect, it, vi } from 'vitest';
import { useState, type KeyboardEvent } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSuggestions } from '../../web/src/suggestions';

/**
 * The one way a text box suggests options (the command palette, @ and / in the chat, @ in a comment): the box keeps
 * the focus and points at an option, the arrows move round the list, Enter (and Tab where asked) or a click picks.
 */

const FRUIT = ['Apple', 'Apricot', 'Banana', 'Cherry'];

function Box({ onPick, input = false, tab = false }: { onPick: (fruit: string) => void; input?: boolean; tab?: boolean }) {
  const [text, setText] = useState('');
  const options = FRUIT.filter((f) => f.toLowerCase().startsWith(text.toLowerCase()));
  const open = text.length > 0;
  const suggest = useSuggestions(options, { open, onPick, query: text, input, tab });
  const field = {
    'aria-label': 'Fruit',
    value: text,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onKeyDown: (e: KeyboardEvent) => void suggest.onKeyDown(e),
    ...suggest.box,
  };
  return (
    <>
      {input ? <input {...field} /> : <textarea {...field} />}
      {open && (
        <ul {...suggest.list} aria-label="Fruit to pick">
          {options.map((o, i) => (
            <li key={o} {...suggest.option(i)}>
              {o}
            </li>
          ))}
        </ul>
      )}
      <button type="button">Elsewhere</button>
    </>
  );
}

const selected = () => screen.getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.textContent;

describe('a text box with suggestions', () => {
  it('points at the first option, moves round the list with the arrows, and starts again when the words change', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Box onPick={() => undefined} />);
    const box = screen.getByRole('textbox', { name: 'Fruit' });
    await user.type(box, 'a');
    expect(selected()).toBe('Apple');
    expect(box.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Apple' }).id);
    expect(box.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id);
    await user.keyboard('{ArrowDown}');
    expect(selected()).toBe('Apricot');
    await user.keyboard('{ArrowDown}');
    expect(selected()).toBe('Apple');
    await user.keyboard('{ArrowUp}');
    expect(selected()).toBe('Apricot');
    await user.type(box, 'p');
    expect(selected()).toBe('Apple');
    // The focus never left the box.
    expect(document.activeElement).toBe(box);
  });

  it('picks with Enter, with Tab only where asked, and not with Shift or Ctrl held', async () => {
    const user = userEvent.setup({ delay: null });
    const picked = vi.fn();
    const { unmount } = render(<Box onPick={picked} />);
    await user.type(screen.getByRole('textbox', { name: 'Fruit' }), 'b');
    await user.keyboard('{Shift>}{Enter}{/Shift}{Control>}{Enter}{/Control}');
    expect(picked).not.toHaveBeenCalled();
    await user.keyboard('{Tab}');
    expect(picked).not.toHaveBeenCalled();
    unmount();
    render(<Box onPick={picked} tab />);
    await user.type(screen.getByRole('textbox', { name: 'Fruit' }), 'ch');
    await user.keyboard('{Tab}');
    expect(picked).toHaveBeenCalledWith('Cherry', 0);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(picked).toHaveBeenLastCalledWith('Cherry', 0);
  });

  it('follows the pointer, and a click picks without taking the focus from the box', async () => {
    const user = userEvent.setup({ delay: null });
    const picked = vi.fn();
    render(<Box onPick={picked} />);
    const box = screen.getByRole('textbox', { name: 'Fruit' });
    await user.type(box, 'a');
    await user.hover(screen.getByRole('option', { name: 'Apricot' }));
    expect(selected()).toBe('Apricot');
    await user.click(screen.getByRole('option', { name: 'Apricot' }));
    expect(picked).toHaveBeenCalledWith('Apricot', 1);
    expect(document.activeElement).toBe(box);
  });

  it('makes an input a combobox that says whether its list is open, and leaves a textarea a text box', async () => {
    const user = userEvent.setup({ delay: null });
    const { unmount } = render(<Box onPick={() => undefined} input />);
    const combo = screen.getByRole('combobox', { name: 'Fruit' });
    expect(combo.getAttribute('aria-expanded')).toBe('false');
    expect(combo.getAttribute('aria-activedescendant')).toBeNull();
    await user.type(combo, 'z');
    // Open with nothing in it: no option to point at, and the keys are the box's.
    expect(combo.getAttribute('aria-expanded')).toBe('true');
    expect(combo.getAttribute('aria-activedescendant')).toBeNull();
    unmount();
    render(<Box onPick={() => undefined} />);
    const text = screen.getByRole('textbox', { name: 'Fruit' });
    expect(text.getAttribute('role')).toBeNull();
    expect(text.getAttribute('aria-expanded')).toBeNull();
    expect(text.getAttribute('aria-autocomplete')).toBe('list');
  });
});
