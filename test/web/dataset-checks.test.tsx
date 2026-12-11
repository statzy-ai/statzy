import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DatasetChecks, DatasetDetail, TeamData } from '../../web/src/api';
import { notificationText } from '../../web/src/Bell';
import { t } from '../../web/src/i18n';
import { DataPage } from '../../web/src/pages/DataPage';
import { ChecksSection, ruleText } from '../../web/src/pages/DatasetChecks';
import { fakeServer } from './fake-server';

/** What a dataset's rows must hold: rules on its whole result, what their last check found, and where a failure shows. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const detail = (checks?: DatasetChecks): DatasetDetail => ({
  name: 'store_targets',
  certified: false,
  description: '',
  connection: 'files',
  parameters: [],
  columns: [
    { name: 'store', type: 'VARCHAR' },
    { name: 'target', type: 'BIGINT' },
  ],
  sql: 'SELECT store, target FROM stores',
  version: 1,
  updated_at: '2026-12-11T10:00:00Z',
  used_by: [],
  can_edit: true,
  ...(checks ? { checks } : {}),
});

describe('a dataset’s checks', () => {
  it('are added one by one, checked at once, and show what each found', async () => {
    const after: DatasetChecks = {
      rules: [
        { kind: 'unique', column: 'store' },
        { kind: 'range', column: 'target', min: 0 },
      ],
      status: 'failed',
      checked_at: new Date().toISOString(),
      results: [
        { passed: false, count: 1 },
        { passed: true, low: 5, high: 1200 },
      ],
      detail: null,
    };
    const server = fakeServer({
      'PUT /api/datasets/store_targets/checks': (req) =>
        (req.body as { checks: unknown[] }).checks.length === 1
          ? { name: 'store_targets', checks: { ...after, rules: [after.rules[0]], results: [after.results[0]] } }
          : { name: 'store_targets', checks: after },
    });
    render(<ChecksSection detail={detail()} canEdit />);
    const user = userEvent.setup();
    expect(screen.getByRole('status').textContent).toBe(t('checks.none'));

    await user.selectOptions(screen.getByRole('combobox', { name: t('checks.kind') }), 'unique');
    expect([...(screen.getByRole('combobox', { name: t('checks.column') }) as HTMLSelectElement).options].map((o) => o.value)).toEqual(['store', 'target']);
    await user.click(screen.getByRole('button', { name: t('checks.add') }));
    await waitFor(() => expect(server.to('PUT /api/datasets/store_targets/checks')).toHaveLength(1));
    expect(server.to('PUT /api/datasets/store_targets/checks')[0]!.body).toEqual({ checks: [{ kind: 'unique', column: 'store' }] });

    // A range is on a column of numbers only, with a bound at least.
    await user.selectOptions(screen.getByRole('combobox', { name: t('checks.kind') }), 'range');
    expect([...(screen.getByRole('combobox', { name: t('checks.column') }) as HTMLSelectElement).options].map((o) => o.value)).toEqual(['target']);
    expect((screen.getByRole('button', { name: t('checks.add') }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByRole('spinbutton', { name: t('checks.min') }), '0');
    await user.click(screen.getByRole('button', { name: t('checks.add') }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(t('checks.failed.one', { n: 1 })));
    expect(server.to('PUT /api/datasets/store_targets/checks')[1]!.body).toEqual({ checks: [{ kind: 'unique', column: 'store' }, { kind: 'range', column: 'target', min: 0 }] });
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain(`${t('checks.unique', { column: 'store' })} · ${t('checks.found.repeated.one', { n: '1' })}`);
    expect(items[1]).toContain(t('checks.found.range', { low: '5', high: '1,200' }));
    expect(screen.getAllByRole('listitem')[0]!.className).toContain('warn-text');
  });

  it('are taken away one by one, checked again by hand, and only read by a viewer', async () => {
    const set: DatasetChecks = { rules: [{ kind: 'rows', min: 1, max: 10 }, { kind: 'not_null', column: 'store' }], status: 'ok', checked_at: new Date().toISOString(), results: [{ passed: true, count: 3 }, { passed: true, count: 0 }], detail: null };
    const server = fakeServer({
      'PUT /api/datasets/store_targets/checks': () => ({ name: 'store_targets', checks: { ...set, rules: [set.rules[1]], results: [set.results[1]] } }),
      'POST /api/datasets/store_targets/checks/run': () => ({ checks: { ...set, status: 'error', results: [], detail: 'Table stores does not exist' } }),
    });
    const { unmount } = render(<ChecksSection detail={detail(set)} canEdit />);
    const user = userEvent.setup();
    expect(screen.getByRole('status').textContent).toContain(t('checks.ok'));
    await user.click(screen.getByRole('button', { name: t('checks.remove', { rule: ruleText(set.rules[0]!) }) }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(server.to('PUT /api/datasets/store_targets/checks')[0]!.body).toEqual({ checks: [{ kind: 'not_null', column: 'store' }] });
    await user.click(screen.getByRole('button', { name: t('fresh.checkNow') }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(t('checks.error', { detail: 'Table stores does not exist' })));
    unmount();

    render(<ChecksSection detail={detail(set)} canEdit={false} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: t('checks.add') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('checks.remove', { rule: ruleText(set.rules[0]!) }) })).toBeNull();
  });

  it('show on the Data page and in the bell when one fails', async () => {
    const team: TeamData = {
      connections: [{ name: 'files', kind: 'files', databases: [] }],
      datasets: [{ name: 'store_targets', certified: false, description: '', connection: 'files', parameters: [], checks: 'failed' }],
      can_manage: false,
      can_edit: true,
      team: 'demo/spain',
    };
    fakeServer({ 'GET /api/data': () => team });
    render(<DataPage />);
    const table = await screen.findByRole('table', { name: t('data.tab.datasets') });
    expect(within(table).getByText(t('checks.tag.failed')).getAttribute('title')).toBe(t('checks.tag.failed.title'));
    expect(notificationText({ kind: 'dataset.checks_failed', subject: { dataset: 'store_targets', failed: '2', href: '/data/dataset/store_targets' } })).toBe(
      t('notif.dataset.checks_failed.other', { dataset: 'store_targets', n: 2 }),
    );
  });
});
