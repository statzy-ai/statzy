import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { t } from '../../../web/src/i18n';
import { AssumptionsBody, BlockProperties, Inspector, type Panel, type PanelTab } from '../../../web/src/pages/dashboard/Inspector';
import type { OutlineBlock } from '../../../web/src/pages/dashboard/outline';

/*
 * The side panel's tabs: those that do not fit its width go into a «More» menu,
 * and the open one always stays in the row. jsdom draws nothing, so the widths
 * are given: each tab 80 px, «More» 60 px, the row 300 px, no gap.
 */

const panels: PanelTab[] = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'selection', label: 'Selection' },
  { id: 'comments', label: 'Comments' },
  { id: 'share', label: 'Share' },
  { id: 'assumptions', label: 'Assumptions', count: 2 },
];

let room = 300;
const widths = { offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'), clientWidth: Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth') };

beforeEach(() => {
  room = 300;
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('insp-more') ? 60 : 80;
    },
  });
  Object.defineProperty(Element.prototype, 'clientWidth', {
    configurable: true,
    get(this: Element) {
      return this.classList.contains('insp-tabs') ? room : 0;
    },
  });
});

afterEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', widths.offsetWidth!);
  Object.defineProperty(Element.prototype, 'clientWidth', widths.clientWidth!);
});

function draw(shown: Panel, onShow = vi.fn()) {
  const view = render(
    <Inspector panels={panels} shown={shown} studio={false} onShow={onShow} chat={null}>
      <p>body</p>
    </Inspector>,
  );
  return { ...view, onShow };
}

const inRow = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

describe('Inspector tabs', () => {
  it('keeps the tabs that fit and puts the rest in «More», with their counts', () => {
    const { onShow } = draw('assistant');
    // 60 for «More», then 80 each while the total stays within 300: three tabs.
    expect(inRow()).toEqual(['Assistant', 'Selection', 'Comments']);
    const more = screen.getByRole('button', { name: 'More panels' });
    // The count of a panel out of the row shows on «More».
    expect(more.textContent).toContain('2');
    fireEvent.click(more);
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Share', 'Assumptions2']);
    fireEvent.click(items[1]!);
    expect(onShow).toHaveBeenCalledWith('assumptions');
  });

  it('always shows the open tab in the row, in its place', () => {
    draw('share');
    expect(inRow()).toEqual(['Assistant', 'Selection', 'Share']);
    expect(screen.getByRole('tab', { name: 'Share' }).getAttribute('aria-selected')).toBe('true');
  });

  it('has no «More» when every tab fits', () => {
    room = 500;
    draw('assistant');
    expect(inRow()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'More panels' })).toBeNull();
  });

  it('closes on Escape, but not from a field where settings are being typed', () => {
    const onShow = vi.fn();
    render(
      <Inspector panels={panels} shown="selection" studio={false} onShow={onShow} chat={null}>
        <input aria-label="Title" />
        <input type="checkbox" aria-label="Show totals" />
        <button type="button">Apply</button>
      </Inspector>,
    );
    screen.getByRole('textbox', { name: 'Title' }).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onShow).not.toHaveBeenCalled();
    screen.getByRole('checkbox', { name: 'Show totals' }).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onShow).toHaveBeenCalledWith(null);
    onShow.mockClear();
    screen.getByRole('button', { name: 'Apply' }).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onShow).toHaveBeenCalledWith(null);
  });

  it('moves with the arrow keys through every panel, those in «More» too', () => {
    const { onShow } = draw('comments');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Comments' }), { key: 'ArrowRight' });
    expect(onShow).toHaveBeenCalledWith('share');
  });
});

describe('the picked block', () => {
  const block = (name: string): OutlineBlock => ({ name, label: name, kind: 'Chart', width: 'half', tab: null, description: null });
  const blocks = [block('First'), block('Middle'), block('Last')];

  it('moves before the one above or after the one below, duplicates or goes, each as one edit', () => {
    const onEdit = vi.fn();
    const view = render(<BlockProperties block={blocks[1]!} index={1} blocks={blocks} busy={false} canAsk={false} onEdit={onEdit} onAsk={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: t('studio.up') }));
    fireEvent.click(screen.getByRole('button', { name: t('studio.down') }));
    fireEvent.click(screen.getByRole('button', { name: t('studio.duplicate') }));
    fireEvent.click(screen.getByRole('button', { name: t('studio.remove') }));
    expect(onEdit.mock.calls.map((c) => c[0])).toEqual([
      { op: 'move', block: 'Middle', target: 'First', place: 'before' },
      { op: 'move', block: 'Middle', target: 'Last', place: 'after' },
      { op: 'duplicate', block: 'Middle' },
      { op: 'remove', block: 'Middle' },
    ]);
    // The first goes no higher; while a change saves, nothing moves.
    view.rerender(<BlockProperties block={blocks[0]!} index={0} blocks={blocks} busy={false} canAsk={false} onEdit={onEdit} onAsk={() => undefined} />);
    expect((screen.getByRole('button', { name: t('studio.up') }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<BlockProperties block={blocks[0]!} index={0} blocks={blocks} busy canAsk={false} onEdit={onEdit} onAsk={() => undefined} />);
    expect((screen.getByRole('button', { name: t('studio.remove') }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the assumptions of a draft', () => {
  it('keeps those not checked yet when one is checked', () => {
    const onChecked = vi.fn();
    render(<AssumptionsBody assumptions={['Sales count paid orders only.', 'Spend is in euros.']} busy={false} onChecked={onChecked} />);
    fireEvent.click(screen.getAllByRole('button', { name: t('assume.checked') })[0]!);
    expect(onChecked).toHaveBeenCalledWith(['Spend is in euros.']);
  });
});
