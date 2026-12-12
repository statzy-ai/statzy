import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Pencil } from 'lucide-react';
import { t } from '../../web/src/i18n';
import { moreItems, type MoreMenuProps } from '../../web/src/pages/dashboard/MoreMenu';
import { pageActions, PaletteActions, type PaletteAction } from '../../web/src/palette-actions';
import { orgSettingsHref, teamSettingsHref } from '../../web/src/settings-tabs';
import { dashboard } from './dashboard/fixtures';

/** The search's actions of the page: the dashboard's "More" menu as one list, and who offers them. */

afterEach(() => cleanup());

const props = (over: Partial<MoreMenuProps> = {}): MoreMenuProps => ({
  dash: dashboard(),
  busy: false,
  onHistory: vi.fn(),
  onSwitch: vi.fn(),
  onCopyLink: vi.fn(),
  onDuplicate: vi.fn(),
  onMove: vi.fn(),
  onArchive: vi.fn(),
  ...over,
});

describe('moreItems', () => {
  it('lists what the menu offers, in its groups, and the search runs the same handlers', () => {
    const onShare = vi.fn();
    const items = moreItems(props({ onShare, onSelect: vi.fn() }), vi.fn());
    expect(items.map((i) => i.id)).toEqual(['share', 'select', 'history', 'copy-link', 'another-tab', 'duplicate', 'archive']);
    expect(items.map((i) => i.group)).toEqual([1, 1, 1, 2, 2, 3, 4]);
    expect(items.find((i) => i.id === 'share')).toMatchObject({ narrow: true, label: t('share.button') });
    items.find((i) => i.id === 'share')!.run();
    expect(onShare).toHaveBeenCalled();
  });

  it('leaves out what an archived dashboard or a reader cannot do, and holds housekeeping while it runs', () => {
    expect(moreItems(props({ dash: dashboard({ archived: true }) }), vi.fn()).map((i) => i.id)).toEqual(['history', 'copy-link', 'another-tab']);
    const reader = moreItems(props({ dash: dashboard({ can_edit: false, can_manage: false }) }), vi.fn());
    expect(reader.map((i) => i.id)).toEqual(['copy-link', 'another-tab', 'duplicate']);
    expect(moreItems(props({ busy: true }), vi.fn()).find((i) => i.id === 'duplicate')!.disabled).toBe(true);
  });

  it('opens the same view in another tab', () => {
    const navigate = vi.fn();
    moreItems(props(), navigate).find((i) => i.id === 'another-tab')!.run();
    expect(navigate).toHaveBeenCalledWith(location.pathname + location.search, { tab: 'focus' });
  });
});

describe('PaletteActions', () => {
  const action = (id: string, over: Partial<PaletteAction> = {}): PaletteAction => ({ id, label: id, icon: Pencil, run: vi.fn(), ...over });

  it('offers the page’s latest actions while it is on screen, without those waiting, and none once it is gone', () => {
    const view = render(<PaletteActions actions={[action('edit'), action('duplicate', { disabled: true })]} />);
    expect(pageActions().map((a) => a.id)).toEqual(['edit']);
    view.rerender(<PaletteActions actions={[action('done'), action('duplicate')]} />);
    expect(pageActions().map((a) => a.id)).toEqual(['done', 'duplicate']);
    view.unmount();
    expect(pageActions()).toEqual([]);
  });

  it('keeps the new page’s actions when one page takes another’s place', () => {
    const view = render(<PaletteActions key="a" actions={[action('a')]} />);
    view.rerender(<PaletteActions key="b" actions={[action('b')]} />);
    expect(pageActions().map((a) => a.id)).toEqual(['b']);
  });
});

describe('settings addresses', () => {
  it('opens a section at its own address, the first one at the plain one', () => {
    expect(teamSettingsHref('demo/sales', 'connections')).toBe('/admin/t/demo/sales?tab=connections');
    expect(teamSettingsHref('demo/sales', 'members')).toBe('/admin/t/demo/sales');
    expect(orgSettingsHref('demo', 'security')).toBe('/admin/o/demo?tab=security');
    expect(orgSettingsHref('demo', 'general')).toBe('/admin/o/demo');
  });
});
