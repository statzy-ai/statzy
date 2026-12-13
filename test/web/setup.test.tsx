import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { Setup } from '../../web/src/pages/Setup';
import { MAX_NAME_LENGTH } from '../../src/shared/limits';
import { fakeServer } from './fake-server';

/** The first run of an installation: naming the organization and its first team, or signing out. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the first-run page', () => {
  it('takes names as long as the server does, says it is creating, and lets the admin sign out instead', async () => {
    let finish: (() => void) | null = null;
    const server = fakeServer({ 'POST /api/setup': () => new Promise((resolve) => (finish = () => resolve({ organization: 'acme', team: 'acme/sales' }))) });
    const onDone = vi.fn(async () => undefined);
    const onSignOut = vi.fn();
    render(<Setup onDone={onDone} onSignOut={onSignOut} />);
    const organization = screen.getByRole('textbox', { name: t('setup.organization') }) as HTMLInputElement;
    expect(organization.maxLength).toBe(MAX_NAME_LENGTH);
    const user = userEvent.setup({ delay: null });
    await user.type(organization, 'Acme');
    await user.type(screen.getByRole('textbox', { name: t('setup.team') }), 'Sales');
    await user.click(screen.getByRole('button', { name: t('setup.create') }));
    expect(await screen.findByRole('button', { name: t('setup.creating') })).toBeTruthy();
    await waitFor(() => expect(finish).not.toBeNull());
    finish!();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(server.to('POST /api/setup')[0]!.body).toEqual({ organization: 'Acme', team: 'Sales' });
    // No app around it: signing out is the way to leave.
    await user.click(screen.getByRole('button', { name: t('nav.signOut') }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
