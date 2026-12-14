import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ChoiceGroup, Segmented } from '../../web/src/choices';

/** Radio groups and tab lists keep the keyboard ARIA promises: one Tab stop, arrows that choose, Home and End. */

function Sizes({ off }: { off?: string }) {
  const [size, setSize] = useState<'s' | 'm' | 'l' | 'xl'>('m');
  return (
    <>
      <button type="button">before</button>
      <Segmented label="Size" value={size} options={['s', 'm', 'l', 'xl'] as const} text={(o) => o.toUpperCase()} onChange={setSize} disabled={(o) => o === off} />
      <button type="button">after</button>
    </>
  );
}

function Pages() {
  const [page, setPage] = useState('one');
  return (
    <ChoiceGroup kind="tab" className="tabs" label="Pages" value={page} values={['one', 'two', 'three']} onChange={setPage}>
      {(item) =>
        ['one', 'two', 'three'].map((p) => (
          <button key={p} {...item(p)}>
            {p}
          </button>
        ))
      }
    </ChoiceGroup>
  );
}

describe('a radio group', () => {
  it('is one stop of Tab, at the chosen item', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Sizes />);
    expect(screen.getByRole('radiogroup', { name: 'Size' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'before' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'M' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'after' }));
  });

  it('chooses with the arrows, round the ends, and with Home and End', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Sizes />);
    screen.getByRole('radio', { name: 'M' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'L', checked: true })).toBe(document.activeElement);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('radio', { name: 'S', checked: true })).toBe(document.activeElement);
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('radio', { name: 'XL', checked: true })).toBe(document.activeElement);
    await user.keyboard('{Home}');
    expect(screen.getByRole('radio', { name: 'S', checked: true })).toBe(document.activeElement);
    await user.keyboard('{End}');
    expect(screen.getByRole('radio', { name: 'XL', checked: true })).toBe(document.activeElement);
    expect(screen.getAllByRole('radio').map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0]);
  });

  it('passes over an item that cannot be chosen', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Sizes off="l" />);
    screen.getByRole('radio', { name: 'M' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'XL', checked: true })).toBe(document.activeElement);
    expect((screen.getByRole('radio', { name: 'L' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('a tab list', () => {
  it('moves with left and right, and leaves up and down to the page', async () => {
    const user = userEvent.setup({ delay: null });
    render(<Pages />);
    screen.getByRole('tab', { name: 'one' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'two', selected: true })).toBe(document.activeElement);
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: 'two', selected: true })).toBe(document.activeElement);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'three', selected: true })).toBe(document.activeElement);
  });
});
