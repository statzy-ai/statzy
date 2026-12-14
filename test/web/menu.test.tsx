import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { ContextMenu, entries, Menu, type MenuEntry } from '../../web/src/menu';

/** Menus drawn from a list keep the menu pattern's keys, close before what they run, and give the focus back. */

const picked: string[] = [];
const list = (disabled = false): MenuEntry[] =>
  entries([
    { id: 'h', heading: 'Page' },
    { id: 'pdf', label: 'PDF', onSelect: () => picked.push('pdf') },
    { id: 'image', label: 'Image', disabled, onSelect: () => picked.push('image') },
    { id: 's', separator: true },
    false,
    { id: 'csv', label: 'Sales as CSV', hint: <span>cut</span>, onSelect: () => picked.push('csv') },
    { id: 'delete', label: 'Delete', danger: true, onSelect: () => picked.push('delete') },
    { id: 'note', note: 'Files keep the filters on screen.' },
    { id: 'area', label: 'North', checked: true, onSelect: () => picked.push('north') },
  ]);

describe('Menu', () => {
  it('draws its entries: headings and notes are not items, a choice of several says whether it is the one', () => {
    render(<Menu label="Download" items={list()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    const menu = screen.getByRole('menu', { name: 'Download' });
    expect(screen.getAllByRole('menuitem').map((x) => x.textContent)).toEqual(['PDF', 'Image', 'Sales as CSVcut', 'Delete']);
    expect(screen.getByRole('menuitemradio', { name: 'North', checked: true })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete' }).className).toContain('danger');
    expect(menu.querySelector('.menu-label')!.textContent).toBe('Page');
    expect(menu.querySelector('.menu-note')!.textContent).toBe('Files keep the filters on screen.');
    expect(menu.querySelectorAll('hr.menu-sep')).toHaveLength(1);
  });

  it('goes along with the arrows, Home, End and a first letter, past items that cannot be chosen', async () => {
    render(<Menu label="Download" items={() => list(true)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(document.activeElement!.textContent).toBe('PDF'));
    const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
    key('ArrowDown');
    expect(document.activeElement!.textContent).toBe('Sales as CSVcut');
    key('End');
    expect(document.activeElement!.textContent).toBe('North');
    key('Home');
    expect(document.activeElement!.textContent).toBe('PDF');
    key('d');
    expect(document.activeElement!.textContent).toBe('Delete');
    key('ArrowDown');
    key('ArrowDown');
    expect(document.activeElement!.textContent).toBe('PDF');
  });

  it('closes before it runs what was picked, and Escape closes it back on its button', () => {
    picked.length = 0;
    render(<Menu label="Download" items={list()} />);
    const button = screen.getByRole('button', { name: 'Download' });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Image' }));
    expect(picked).toEqual(['image']);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(button);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

function Tab() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [done, setDone] = useState('');
  return (
    <>
      <button type="button" id="tab-sales" onContextMenu={(e) => setAt({ x: e.clientX, y: e.clientY })}>
        Sales
      </button>
      <button type="button">Elsewhere</button>
      <p>{done}</p>
      {at && (
        <ContextMenu
          at={at}
          label="Sales tab"
          back={() => document.getElementById('tab-sales')}
          onClose={() => setAt(null)}
          items={[
            { id: 'pin', label: 'Pin', onSelect: () => setDone('pinned') },
            { id: 'dup', label: 'Duplicate', disabled: true, onSelect: () => setDone('copied') },
            { id: 'close', label: 'Close', onSelect: () => setDone('closed') },
          ]}
        />
      )}
    </>
  );
}

describe('ContextMenu', () => {
  it('opens where it was asked for, on its first item, and moves with the arrows', () => {
    render(<Tab />);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Sales' }), { clientX: 40, clientY: 30 });
    const menu = screen.getByRole('menu', { name: 'Sales tab' });
    expect(menu.style.left).toBe('40px');
    expect(menu.style.top).toBe('30px');
    expect(document.activeElement!.textContent).toBe('Pin');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement!.textContent).toBe('Close');
  });

  it('closes with Escape or Tab, giving the focus back to what it was for', () => {
    render(<Tab />);
    const tab = screen.getByRole('button', { name: 'Sales' });
    for (const key of ['Escape', 'Tab']) {
      fireEvent.contextMenu(tab);
      expect(screen.getByRole('menu')).toBeTruthy();
      fireEvent.keyDown(document.activeElement!, { key });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(tab);
    }
  });

  it('runs what was picked after closing, then gives the focus back; a click outside closes it', () => {
    const frames = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
      run(0);
      return 0;
    });
    render(<Tab />);
    const tab = screen.getByRole('button', { name: 'Sales' });
    fireEvent.contextMenu(tab);
    act(() => screen.getByRole('menuitem', { name: 'Close' }).click());
    expect(screen.getByText('closed')).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(tab);
    fireEvent.contextMenu(tab);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('menu')).toBeNull();
    frames.mockRestore();
  });
});
