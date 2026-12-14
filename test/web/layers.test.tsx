import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { openLayers, useEscapeLayer } from '../../web/src/layers';
import { ConfirmHost, confirmAction, Dialog, Popover } from '../../web/src/ui';

/** Escape closes what is on top, and only that: a menu before its dialog, a question before its menu. */

function DialogWithMenu() {
  const [open, setOpen] = useState(true);
  return open ? (
    <Dialog label="Settings" onClose={() => setOpen(false)}>
      <Popover label="Actions">{() => <button type="button" role="menuitem">Rename</button>}</Popover>
      <input aria-label="Search" onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()} />
    </Dialog>
  ) : (
    <p>closed</p>
  );
}

function Panel({ name, pass, onClose }: { name: string; pass?: () => boolean; onClose: () => void }) {
  useEscapeLayer(true, () => (pass?.() ? false : onClose()));
  return <p>{name}</p>;
}

describe('the layers open over the page', () => {
  it('close top-most first: the menu in a dialog, then the dialog', async () => {
    const view = render(<DialogWithMenu />);
    const button = screen.getByRole('button', { name: 'Actions' });
    fireEvent.click(button);
    await waitFor(() => expect(document.activeElement!.textContent).toBe('Rename'));
    expect(openLayers()).toBe(2);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('closed')).toBeTruthy();
    expect(openLayers()).toBe(0);
    view.unmount();
  });

  it('leave the key to a field that uses it', () => {
    render(<DialogWithMenu />);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search' }), { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
  });

  it('answer a question asked from a menu with no, and leave the menu open', async () => {
    render(
      <>
        <ConfirmHost />
        <Popover label="Views">{() => <button type="button">Replace</button>}</Popover>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Views' }));
    let answer: Promise<boolean>;
    act(() => {
      answer = confirmAction('Replace “Last week”?');
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    await expect(answer!).resolves.toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('menu', { name: 'Views' })).toBeTruthy();
  });

  it('ask the one under when the top-most lets the key pass', () => {
    const closed: string[] = [];
    let passing = true;
    render(
      <>
        <Panel name="below" onClose={() => closed.push('below')} />
        <Panel name="docked" pass={() => passing} onClose={() => closed.push('docked')} />
      </>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).toEqual(['below']);
    passing = false;
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).toEqual(['below', 'docked']);
  });
});
