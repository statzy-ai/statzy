import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { MyDeliveries } from '../../web/src/pages/MyDeliveries';
import { fakeServer } from './fake-server';

/** The dashboards a person sends to themselves, listed on their home page. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const delivery = { id: 's1', frequency: 'daily', weekday: null, month_day: null, hour: 7, paused: false, next_run_at: null, last_error: null, dashboard: 'sales', title: 'Sales' };

describe('MyDeliveries', () => {
  it('says why one stopped going out, and resumes it', async () => {
    let deliveries: object[] = [{ ...delivery, paused: true, last_error: 'unpublished' }];
    const server = fakeServer({
      'GET /api/me/subscriptions': () => ({ deliveries }),
      'PUT /api/schedules/s1': () => {
        deliveries = [delivery];
        return delivery;
      },
    });
    render(<MyDeliveries />);
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByText(t('schedule.error.unpublished'), { exact: false })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('app.actionOn', { action: t('schedule.resume'), item: 'Sales' }) }));
    expect(server.to('PUT /api/schedules/s1')[0]!.body).toEqual({ paused: false });
    await waitFor(() => expect(screen.queryByRole('button', { name: t('app.actionOn', { action: t('schedule.resume'), item: 'Sales' }) })).toBeNull());
    expect(screen.queryByText(t('schedule.error.unpublished'), { exact: false })).toBeNull();
    expect(screen.getByRole('button', { name: t('myDeliveries.stopOf', { title: 'Sales' }) })).toBeTruthy();
  });
});
