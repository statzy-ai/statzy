import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FavouriteButton } from '../../../web/src/pages/dashboard/FavouriteButton';
import { onToast, type Toast } from '../../../web/src/toast';
import { Fail, fakeServer } from '../fake-server';

/** The star that keeps a dashboard among the person's favourites. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FavouriteButton', () => {
  it('goes back and says why when the server refuses', async () => {
    const toasts: (Toast | null)[] = [];
    const off = onToast((toast) => toasts.push(toast));
    fakeServer({ 'PUT /api/dashboards/sales/favourite': () => new Fail(503, 'The server is busy.') });
    const onChange = vi.fn();
    render(<FavouriteButton name="sales" title="Sales" on={false} onChange={onChange} />);
    await userEvent.setup({ delay: null }).click(screen.getByRole('button'));
    await waitFor(() => expect(toasts).toEqual([{ tone: 'warn', text: 'The server is busy.' }]));
    expect(onChange.mock.calls).toEqual([[true], [false]]);
    off();
  });
});
