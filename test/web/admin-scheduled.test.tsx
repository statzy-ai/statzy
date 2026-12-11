import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadLanguage, setLanguage, t, translateError } from '../../web/src/i18n';
import { Scheduled } from '../../web/src/pages/AdminScheduled';
import { Fail, fakeServer } from './fake-server';

/** A team's scheduled work for its leads: how each last went, and pausing one. */

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const run = { frequency: 'daily', weekday: null, month_day: null, hour: 8, next_run_at: '2026-12-11T07:00:00Z', last_run_at: '2026-12-10T07:00:00Z' };

describe('the team’s scheduled work', () => {
  it('says when the read after a pause fails, keeping what it shows, with a way to read again', async () => {
    let reads = 0;
    fakeServer({
      'GET /api/admin/teams/demo/spain/scheduled': () =>
        ++reads === 2
          ? new Fail(503, 'The server is busy.')
          : {
              deliveries: [{ ...run, id: 'd1', dashboard: 'sales', title: 'Sales', kind: 'delivery', personal: false, by: 'Marta', recipients: 3, outside: 0, last_status: 'sent', last_error: null, failures: 0, paused: reads > 2 }],
              investigations: [],
              extracts: [],
            },
      'PATCH /api/admin/teams/demo/spain/scheduled/deliveries/d1': () => ({ id: 'd1', paused: true }),
    });
    render(<Scheduled team="demo/spain" />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: t('schedule.pause') }));
    expect(await screen.findByText(/The server is busy\./)).toBeTruthy();
    expect(screen.getByText(/could not be read again/)).toBeTruthy();
    // What it read stays: the row is still there.
    expect(screen.getByRole('button', { name: t('schedule.pause') })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('button', { name: t('schedule.resume') })).toBeTruthy();
    expect(screen.queryByText(/The server is busy\./)).toBeNull();
  });

  it('marks a failing extract as failing, with why in the reader’s language', async () => {
    await loadLanguage('es');
    setLanguage('es');
    const failed = { id: 'e1', dataset: 'sales', table_name: 'sales_history', every_minutes: 15, next_run_at: null, last_run_at: '2026-12-10T07:00:00Z', paused: false };
    fakeServer({
      'GET /api/admin/teams/demo/spain/scheduled': () => ({
        deliveries: [],
        investigations: [],
        extracts: [{ ...failed, last_status: 'failed', last_error: 'The extract took longer than 10 minutes and was stopped.', last_error_code: 'extract.too_long', last_error_params: { p1: 10 } }],
      }),
    });
    render(<Scheduled team="demo/spain" />);
    const said = translateError('', 'extract.too_long', { p1: 10 });
    expect(said).toMatch(/^La extracción tardó más de 10 minutos/);
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.getByText(t('scheduled.failing'))).toBeTruthy();
  });

  it('says how each last went, a failing one with its reason, and pauses one', async () => {
    let paused = false;
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/scheduled': () => ({
        deliveries: [
          { ...run, id: 'd1', dashboard: 'sales', title: 'Sales', kind: 'delivery', personal: false, by: 'Marta', recipients: 3, outside: 1, last_status: 'failed', last_error: 'send_failed', failures: 3, paused },
          { ...run, id: 'd2', dashboard: 'sales', title: 'Sales', kind: 'alert', personal: true, by: 'Luis', recipients: 1, outside: 0, last_status: 'sent', last_error: null, failures: 0, paused: false },
        ],
        investigations: [{ ...run, id: 'i1', question: 'Why did sales drop?', by: 'Ana', recipients: 1, last_status: 'quiet', last_error: null, failures: 0, paused: false }],
        extracts: [],
      }),
      'PATCH /api/admin/teams/demo/spain/scheduled/deliveries/d1': () => {
        paused = true;
        return { id: 'd1', paused: true };
      },
    });
    render(<Scheduled team="demo/spain" />);
    expect(await screen.findByText(`${t('schedule.error.send_failed')} ${t('scheduled.failures', { n: 3 })}`)).toBeTruthy();
    expect(screen.getByText(t('scheduled.by', { name: 'Marta', n: 4 }))).toBeTruthy();
    expect(screen.getByText(t('scheduled.toThemselves', { name: 'Luis' }))).toBeTruthy();
    expect(screen.getByText('Why did sales drop?')).toBeTruthy();
    expect(screen.getByText(t('scheduled.extracts.none'))).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: t('schedule.pause') })[0]!);
    await waitFor(() => expect(server.requests.some((r) => r.method === 'PATCH')).toBe(true));
    expect(server.requests.find((r) => r.method === 'PATCH')!.body).toEqual({ paused: true });
    expect(await screen.findByRole('button', { name: t('schedule.resume') })).toBeTruthy();
  });
  it('hands a delivery over to a service account; someone’s own delivery is not offered, nor a viewer for a team’s one', async () => {
    let runsAs: unknown = null;
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/scheduled': () => ({
        deliveries: [
          { ...run, id: 'd1', dashboard: 'sales', title: 'Sales', kind: 'delivery', personal: false, by: 'Marta', author_here: false, runs_as: runsAs, recipients: 3, outside: 0, last_status: 'failed', last_error: 'owner_left', failures: 0, paused: true },
          { ...run, id: 'd2', dashboard: 'sales', title: 'Mine', kind: 'delivery', personal: true, by: 'Luis', author_here: true, runs_as: null, recipients: 1, outside: 0, last_status: 'sent', last_error: null, failures: 0, paused: false },
        ],
        investigations: [],
        extracts: [],
        service_accounts: [
          { id: 's1', name: 'Reports', role: 'editor' },
          { id: 's2', name: 'Sheet', role: 'viewer' },
        ],
      }),
      'PUT /api/admin/teams/demo/spain/scheduled/deliveries/d1/run-as': () => {
        runsAs = { id: 's1', name: 'Reports', service: true };
        return { id: 'd1', what: 'Sales', runs_as: runsAs };
      },
    });
    render(<Scheduled team="demo/spain" />);
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByRole('button', { name: `${t('scheduled.runAs.button')} Sales` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: `${t('scheduled.runAs.button')} Mine` })).toBeNull();
    await user.click(screen.getByRole('button', { name: `${t('scheduled.runAs.button')} Sales` }));
    const dialog = await screen.findByRole('dialog', { name: t('scheduled.runAs.title', { what: 'Sales' }) });
    const select = within(dialog).getByRole('combobox', { name: t('scheduled.runAs.label') }) as HTMLSelectElement;
    // Its author left: not offered. A viewer cannot send it: offered, not to pick.
    const options = within(select).getAllByRole('option') as HTMLOptionElement[];
    expect(options.map((o) => [o.textContent, o.disabled])).toEqual([
      [t('scheduled.runAs.me'), false],
      [t('scheduled.runAs.service', { name: 'Reports' }), false],
      [t('scheduled.runAs.viewer', { name: 'Sheet' }), true],
    ]);
    expect(within(dialog).getByText(t('scheduled.runAs.paused'))).toBeTruthy();
    await user.selectOptions(select, 's1');
    await user.click(within(dialog).getByRole('button', { name: t('scheduled.runAs.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.requests.find((r) => r.method === 'PUT')!.body).toEqual({ run_as: 's1' });
    expect(await screen.findByText(new RegExp(t('scheduled.runsAs', { name: 'Reports' })))).toBeTruthy();
  });
});
