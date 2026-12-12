import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../../web/src/i18n';
import { CompareView } from '../../../web/src/pages/dashboard/CompareView';
import { PublishPopover } from '../../../web/src/pages/dashboard/PublishPopover';
import { Fail, fakeServer } from '../fake-server';
import { dashboard, pageData } from './fixtures';

/**
 * Two versions of a dashboard side by side: by default the published one and
 * the draft, with the same filters on both, and what differs said in words.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const search = { name: 'q', type: 'search' as const, label: 'Campaign' };
const published = dashboard({ published: true, published_version: 3, draft_version: 5, version: { kind: 'published', number: 3, author: 'Luis' }, doc: { filters: [search] } });
const draft = dashboard({ published: true, published_version: 3, draft_version: 5, version: { kind: 'draft', number: 5 }, doc: { filters: [search] } });
const versions = { 'GET /api/dashboards/sales': (req: { query: URLSearchParams }) => (req.query.get('version') === 'published' ? published : draft) };

describe('comparing two versions', () => {
  it('draws the published version and the draft side by side, says what differs, and filters both at once', async () => {
    const server = fakeServer({
      ...versions,
      'GET /api/dashboards/sales/compare': () => ({ from: 3, to: 5, changes: { added: ['notes'], changed: ['totals'], removed: [], settings: true } }),
      'GET /api/dashboards/sales/data': () => pageData(),
    });
    render(<CompareView name="sales" team="demo/spain" theme="light" to="draft" from={null} />);
    expect(await screen.findByRole('region', { name: t('compare.published', { n: 3 }) })).toBeTruthy();
    expect(screen.getByRole('region', { name: t('compare.draft', { n: 5 }) })).toBeTruthy();
    expect(screen.getByText(/Luis/)).toBeTruthy();
    const line = (await screen.findAllByRole('status')).find((el) => el.classList.contains('compare-changes'))!;
    expect(line.textContent).toContain(t('compare.changed', { blocks: 'totals' }));
    expect(line.textContent).toContain(t('compare.added', { blocks: 'notes' }));
    expect(line.textContent).toContain(t('hist.settings'));
    expect(line.textContent).toContain(t('compare.outlined'));
    expect(document.querySelectorAll('iframe')).toHaveLength(2);
    // Each side reads its own version's data; the comparison asked for the defaults.
    await waitFor(() => expect(server.to('GET /api/dashboards/sales/data').map((r) => r.query.get('version')).sort()).toEqual(['draft', 'published']));
    expect(server.to('GET /api/dashboards/sales/compare')[0]!.query.toString()).toBe('');
    // A filter set once reads both sides with it.
    await userEvent.setup({ delay: null }).type(screen.getByLabelText('Campaign'), 'fiber');
    await waitFor(() =>
      expect(
        server
          .to('GET /api/dashboards/sales/data')
          .filter((r) => r.query.get('q') === 'fiber')
          .map((r) => r.query.get('version'))
          .sort(),
      ).toEqual(['draft', 'published']),
    );
    expect(screen.getByRole('link', { name: t('compare.back') }).getAttribute('href')).toBe('/d/sales?version=draft');
  });

  it('names the versions it was asked for, and says when they show the same page', async () => {
    const server = fakeServer({
      'GET /api/dashboards/sales': (req) => dashboard({ version: { kind: 'history', number: Number(req.query.get('version')) } }),
      'GET /api/dashboards/sales/compare': () => ({ from: 1, to: 2, changes: { added: [], changed: [], removed: [], settings: false } }),
      'GET /api/dashboards/sales/data': () => pageData(),
    });
    render(<CompareView name="sales" team="demo/spain" theme="light" to="2" from={1} />);
    expect(await screen.findByText(t('compare.same'))).toBeTruthy();
    expect(screen.getByRole('region', { name: t('hist.version', { n: 1 }) })).toBeTruthy();
    expect(screen.getByRole('region', { name: t('hist.version', { n: 2 }) })).toBeTruthy();
    expect(server.to('GET /api/dashboards/sales/compare')[0]!.query.toString()).toBe('from=1&to=2');
  });

  it('says so when there is nothing to compare', async () => {
    fakeServer({
      'GET /api/dashboards/sales': () => new Fail(404, 'There is no dashboard "sales" that you can edit in this team.'),
      'GET /api/dashboards/sales/compare': () => new Fail(404, 'There is no dashboard "sales" that you can edit in this team.'),
    });
    render(<CompareView name="sales" team="demo/spain" theme="light" to="draft" from={null} />);
    expect(await screen.findByRole('heading', { name: t('compare.missing') })).toBeTruthy();
  });

  it('is offered before publishing changes to a dashboard published before', async () => {
    const user = userEvent.setup({ delay: null });
    const view = render(<PublishPopover name="sales" dash={draft} team="Spain" assumptions={0} onPublished={() => undefined} onStale={() => undefined} />);
    await user.click(screen.getByRole('button', { name: t('dash.publish') }));
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: t('dash.publish.compare') }).getAttribute('href')).toBe('/d/sales?compare=draft');
    view.unmount();
    // Never published: everything is new, there is nothing to compare with.
    render(<PublishPopover name="sales" dash={dashboard()} team="Spain" assumptions={0} onPublished={() => undefined} onStale={() => undefined} />);
    await user.click(screen.getByRole('button', { name: t('dash.publish') }));
    expect(within(screen.getByRole('dialog')).queryByRole('link', { name: t('dash.publish.compare') })).toBeNull();
  });
});
