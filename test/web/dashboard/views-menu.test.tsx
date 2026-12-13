import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../../web/src/i18n';
import { ConfirmHost } from '../../../web/src/ui';
import { ViewsMenu } from '../../../web/src/pages/dashboard/ViewsMenu';
import { Fail, fakeServer } from '../fake-server';

/** Saved views beside a dashboard's filters. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const VIEWS = [
  { id: 'v1', name: 'North', query: 'region=North&tab=detail', mine: true, shared: false, is_default: true, owner: 'Luis' },
  { id: 'v2', name: 'Team view', query: 'period=last_7_days', mine: false, shared: true, is_default: false, owner: 'Ana' },
];

describe('the views menu', () => {
  it('applies a view on a click, and saves the filters on screen', async () => {
    const server = fakeServer({ 'GET /api/dashboards/sales/views': () => ({ views: VIEWS }), 'POST /api/dashboards/sales/views': () => ({ id: 'v3' }) });
    const onApply = vi.fn();
    render(<ViewsMenu name="sales" current="region=South" canShare={false} onApply={onApply} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('views.button') }));
    await user.click(await screen.findByRole('button', { name: /Team view/ }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({ values: { period: 'last_7_days' }, tab: null });

    await user.click(screen.getByRole('button', { name: t('views.button') }));
    // A reader saves their own views, without sharing them.
    expect(screen.queryByText(t('views.shareWithAll'))).toBeNull();
    await user.type(screen.getByRole('textbox', { name: t('views.saveAs') }), 'South');
    await user.click(screen.getByRole('checkbox', { name: t('views.openByDefault') }));
    await user.click(screen.getByRole('button', { name: t('views.save') }));
    await waitFor(() => expect(server.requests.some((r) => r.method === 'POST')).toBe(true));
    expect(server.requests.find((r) => r.method === 'POST')!.body).toEqual({ name: 'South', query: 'region=South', default: true });
    // Saved: the form starts over, "open by default" unticked.
    await waitFor(() => expect((screen.getByRole('checkbox', { name: t('views.openByDefault') }) as HTMLInputElement).checked).toBe(false));
  });

  it('asks before replacing a view of the person’s with the same name', async () => {
    const server = fakeServer({ 'GET /api/dashboards/sales/views': () => ({ views: VIEWS }), 'POST /api/dashboards/sales/views': () => ({ id: 'v1' }) });
    render(
      <>
        <ConfirmHost />
        <ViewsMenu name="sales" current="region=South" canShare={false} onApply={vi.fn()} />
      </>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('views.button') }));
    await screen.findAllByRole('button', { name: /North/ });
    await user.type(screen.getByRole('textbox', { name: t('views.saveAs') }), 'North');
    await user.click(screen.getByRole('button', { name: t('views.save') }));
    const asked = await screen.findByRole('alertdialog');
    expect(asked.textContent).toContain(t('views.replaceConfirm', { name: 'North' }));
    await user.click(within(asked).getByRole('button', { name: t('common.cancel') }));
    expect(server.requests.some((r) => r.method === 'POST')).toBe(false);
    await user.click(screen.getByRole('button', { name: t('views.save') }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('views.replace') }));
    await waitFor(() => expect(server.requests.filter((r) => r.method === 'POST')).toHaveLength(1));
  });

  it('lets an editor stop sharing a view someone else shared, and no reader', async () => {
    const server = fakeServer({ 'GET /api/dashboards/sales/views': () => ({ views: VIEWS }), 'PATCH /api/dashboards/sales/views/v2': () => ({ ok: true }) });
    const { unmount } = render(<ViewsMenu name="sales" current="" canShare={false} onApply={vi.fn()} />);
    const user = userEvent.setup();
    const unshare = t('views.unshareOf', { name: 'Team view', owner: 'Ana' });
    await user.click(screen.getByRole('button', { name: t('views.button') }));
    await screen.findByRole('button', { name: /Team view/ });
    expect(screen.queryByRole('button', { name: unshare })).toBeNull();
    unmount();
    render(<ViewsMenu name="sales" current="" canShare onApply={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: t('views.button') }));
    await user.click(await screen.findByRole('button', { name: unshare }));
    await waitFor(() => expect(server.requests.find((r) => r.method === 'PATCH')?.body).toEqual({ shared: false }));
  });

  it('says why the views could not be read, rather than that there are none', async () => {
    fakeServer({ 'GET /api/dashboards/sales/views': () => new Fail(500, 'The views could not be read.') });
    render(<ViewsMenu name="sales" current="" canShare={false} onApply={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('views.button') }));
    expect((await screen.findByRole('alert')).textContent).toBe('The views could not be read.');
    expect(screen.queryByText(t('views.none'))).toBeNull();
  });
});
