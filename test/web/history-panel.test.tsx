import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { HistoryPanel } from '../../web/src/pages/HistoryPanel';
import { Fail, fakeServer } from './fake-server';

/** The versions of a dashboard: a page at a time, and what each changed. */

afterEach(() => {
  vi.unstubAllGlobals();
});

const at = new Date().toISOString();
const version = (number: number, changes: Record<string, unknown> = {}) => ({
  number,
  author: 'Ana',
  source: 'web',
  saved_at: at,
  changes: { added: [], changed: [], removed: [], settings: false, ...changes },
});

describe('the history panel', () => {
  it('views a version, and brings back an earlier one, but not the draft itself', async () => {
    fakeServer({ 'GET /api/dashboards/sales/versions': () => ({ draft: 4, published: 3, more: false, versions: [version(4), version(3)] }) });
    const onView = vi.fn();
    const onRestore = vi.fn();
    render(<HistoryPanel name="sales" shown={3} reloadKey={0} busy={false} onView={onView} onRestore={onRestore} />);
    await screen.findByText(t('hist.version', { n: 4 }));
    const user = userEvent.setup({ delay: null });
    // The draft is the latest: viewed, never brought back over itself.
    expect(screen.getAllByRole('button', { name: t('hist.restore') })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: t('hist.view') }));
    expect(onView).toHaveBeenCalledWith(4, true);
    await user.click(screen.getByRole('button', { name: t('hist.restore') }));
    expect(onRestore).toHaveBeenCalledWith(3);
    // Any version but the published one compares with it, side by side: the draft by its name.
    const compare = screen.getAllByRole('link', { name: t('hist.compare') });
    expect(compare.map((a) => a.getAttribute('href'))).toEqual(['/d/sales?compare=draft']);
  });

  it('compares an earlier version with the published one, and nothing before anything is published', async () => {
    fakeServer({ 'GET /api/dashboards/sales/versions': () => ({ draft: 5, published: 4, more: false, versions: [version(5), version(4), version(3)] }) });
    const view = render(<HistoryPanel name="sales" shown={5} reloadKey={0} busy={false} onView={() => undefined} onRestore={() => undefined} />);
    await screen.findByText(t('hist.version', { n: 3 }));
    expect(screen.getAllByRole('link', { name: t('hist.compare') }).map((a) => a.getAttribute('href'))).toEqual(['/d/sales?compare=draft', '/d/sales?compare=3']);
    view.unmount();
    fakeServer({ 'GET /api/dashboards/sales/versions': () => ({ draft: 2, published: null, more: false, versions: [version(2), version(1)] }) });
    render(<HistoryPanel name="sales" shown={2} reloadKey={0} busy={false} onView={() => undefined} onRestore={() => undefined} />);
    await screen.findByText(t('hist.version', { n: 1 }));
    expect(screen.queryByRole('link', { name: t('hist.compare') })).toBeNull();
  });

  it('forgets a read that failed once the list is read again', async () => {
    let fail = true;
    fakeServer({ 'GET /api/dashboards/sales/versions': () => (fail ? new Fail(500, 'The versions could not be read.') : { draft: 4, published: null, more: false, versions: [version(4)] }) });
    const panel = (reloadKey: number) => <HistoryPanel name="sales" shown={4} reloadKey={reloadKey} busy={false} onView={() => undefined} onRestore={() => undefined} />;
    const view = render(panel(0));
    expect(await screen.findByText('The versions could not be read.')).toBeTruthy();
    fail = false;
    view.rerender(panel(1));
    expect(await screen.findByText(t('hist.version', { n: 4 }))).toBeTruthy();
    expect(screen.queryByText('The versions could not be read.')).toBeNull();
  });

  it('shows older versions on request, below the ones listed, and says what moved or changed the look', async () => {
    const server = fakeServer({
      'GET /api/dashboards/sales/versions': (req) =>
        req.query.get('before') === '3'
          ? { draft: 4, published: null, more: false, versions: [version(2, { look: true }), version(1)] }
          : { draft: 4, published: null, more: true, versions: [version(4, { moved: true }), version(3)] },
    });
    render(<HistoryPanel name="sales" shown={4} reloadKey={0} busy={false} onView={() => undefined} onRestore={() => undefined} />);
    expect(await screen.findByText(t('hist.moved'))).toBeTruthy();
    expect(screen.queryByText(t('hist.version', { n: 2 }))).toBeNull();
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('hist.older') }));
    expect(await screen.findByText(t('hist.version', { n: 2 }))).toBeTruthy();
    expect(screen.getByText(t('hist.look'))).toBeTruthy();
    const listed = screen.getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent);
    expect(listed).toEqual([4, 3, 2, 1].map((n) => t('hist.version', { n })));
    expect(screen.queryByRole('button', { name: t('hist.older') })).toBeNull();
    expect(server.to('GET /api/dashboards/sales/versions').map((r) => r.query.get('before'))).toEqual([null, '3']);
  });
});
