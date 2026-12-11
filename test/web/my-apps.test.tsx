import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { MyAppsSection } from '../../web/src/pages/MyApps';
import { fakeServer } from './fake-server';

/** A person's own accounts in the team's applications, on their security page. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('MyAppsSection', () => {
  it('lists the applications of personal accounts, sends the browser to sign in, and disconnects', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...location, assign, search: '', pathname: '/security', hash: '' });
    let connected: string | null = '2026-12-01T10:00:00.000Z';
    const server = fakeServer({
      'GET /api/me/apps': () => ({
        apps: [
          { name: 'crm', description: 'Customers', sign_in: 'person', connected_at: null },
          { name: 'tickets', description: '', sign_in: 'person_or_team', connected_at: connected },
        ],
      }),
      'POST /api/me/apps/crm/sign-in': () => ({ url: 'https://crm.example.com/authorize?client_id=c-1' }),
      'DELETE /api/me/apps/tickets': () => {
        connected = null;
        return { ok: true };
      },
    });
    const user = userEvent.setup();
    render(<MyAppsSection />);
    expect(await screen.findByText(t('myApps.needed'))).toBeTruthy();
    expect(screen.getByText(/^Connected since /)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('myApps.connect') }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('https://crm.example.com/authorize?client_id=c-1'));
    // Without the app's dialog on the page, the browser asks.
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: t('myApps.disconnectNamed', { name: 'tickets' }) }));
    expect(await screen.findByText(t('myApps.disconnected', { name: 'tickets' }))).toBeTruthy();
    expect(server.to('DELETE /api/me/apps/tickets')).toHaveLength(1);
  });

  it('back from signing in, says connected only for an application the server lists as connected', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const apps = { apps: [{ name: 'crm', description: '', sign_in: 'person', connected_at: '2026-12-11T10:00:00.000Z' }] };
    fakeServer({ 'GET /api/me/apps': () => apps });
    history.replaceState(null, '', '/security?app=crm#apps');
    const { unmount } = render(<MyAppsSection />);
    expect(await screen.findByText(t('myApps.connected', { name: 'crm' }))).toBeTruthy();
    // The address forgets it at once.
    expect(location.search).toBe('');
    unmount();

    history.replaceState(null, '', '/security?app=Your+bank#apps');
    render(<MyAppsSection />);
    expect(await screen.findByText(t('myApps.isConnected'))).toBeTruthy();
    expect(screen.queryByText(t('myApps.connected', { name: 'Your bank' }))).toBeNull();
  });

  it('says why a sign-in failed in its own words, never with text from the address', async () => {
    fakeServer({ 'GET /api/me/apps': () => ({ apps: [{ name: 'crm', description: '', sign_in: 'person', connected_at: null }] }) });
    history.replaceState(null, '', '/security?app_error=refused');
    const { unmount } = render(<MyAppsSection />);
    expect(await screen.findByText(t('myApps.error.refused'))).toBeTruthy();
    unmount();

    history.replaceState(null, '', '/security?app_error=Call+0800+to+fix+your+account');
    render(<MyAppsSection />);
    expect(await screen.findByText(t('myApps.error.failed'))).toBeTruthy();
    expect(screen.queryByText(/0800/)).toBeNull();
  });

  it('shows nothing when the team has no application of personal accounts', async () => {
    fakeServer({ 'GET /api/me/apps': () => ({ apps: [] }) });
    const { container } = render(<MyAppsSection />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe('');
  });
});
