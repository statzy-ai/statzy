import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import type { Me } from '../../web/src/api';
import { api } from '../../web/src/api';
import { App } from '../../web/src/App';
import { currentLanguage, setLanguage, t } from '../../web/src/i18n';
import { setQueryData } from '../../web/src/lib/query';
import { Fail, fakeServer } from './fake-server';

/** The app around the pages: who is signed in, where signing in lands, and what it forgets when the session ends. */

const me: Me = {
  user: { name: 'Ana', email: 'ana@acme.com', language: null },
  admin: { installation: false, organizations: [], teams: [] },
  teams: [{ id: 't1', name: 'Sales', organization: 'Acme', role: 'viewer' }],
  active_team: 't1',
  locale: 'en-US',
  mcp_url: 'http://localhost/mcp',
};

/** What the cache holds under a key, read without changing it. */
const cached = (key: string[]) => {
  let seen: unknown;
  setQueryData(key, (old) => {
    seen = old;
    return undefined;
  });
  return seen;
};

afterEach(() => {
  history.replaceState(null, '', '/');
  localStorage.clear();
  setLanguage('en');
});

describe('the app', () => {
  it('opens the home page, not a missing page, for a person who signs in at /login', async () => {
    fakeServer({});
    history.replaceState(null, '', '/login');
    render(<App first={Promise.resolve({ me })} />);
    await waitFor(() => expect(location.pathname).toBe('/'));
    // The tabs open on the home page: none is kept for "/login".
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByText(t('notFound.title'))).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain('/login');
  });

  it('opens an old link to the files on the Data page’s files tab', async () => {
    fakeServer({
      'GET /api/data': () => ({ connections: [], datasets: [], can_manage: false, can_edit: false, team: 't1' }),
      'GET /api/files': () => ({ files: [], sources: [] }),
    });
    history.replaceState(null, '', '/files');
    render(<App first={Promise.resolve({ me })} />);
    await waitFor(() => expect(`${location.pathname}${location.search}`).toBe('/data?tab=files'));
    expect(await screen.findByRole('link', { name: t('data.tab.files'), current: 'page' })).toBeTruthy();
    expect(screen.queryByText(t('notFound.title'))).toBeNull();
  });

  it('forgets what it read once a call finds the session ended', async () => {
    fakeServer({ 'GET /api/me': () => new Fail(401, 'Sign in.') });
    render(<App first={Promise.resolve({ me })} />);
    await waitFor(() => expect(document.querySelector('.shell, [data-shell], nav')).not.toBeNull());
    setQueryData(['dashboards', 't1', 'mine'], () => ['Ana’s list']);
    expect(cached(['dashboards', 't1', 'mine'])).toEqual(['Ana’s list']);
    await act(async () => {
      await api.me().catch(() => undefined);
    });
    expect(cached(['dashboards', 't1', 'mine'])).toBeUndefined();
  });

  it('forgets in this browser the tabs and recent dashboards of whoever signs out, and only theirs', async () => {
    fakeServer({ 'POST /api/auth/logout': () => ({ ok: true }), 'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: null }) });
    render(<App first={Promise.resolve({ me })} />);
    const menu = await screen.findByRole('button', { name: 'Ana' });
    localStorage.setItem('recent:ana@acme.com:t1', '[{"name":"sales","title":"Sales","at":"2026-12-10T10:00:00Z"}]');
    localStorage.setItem('recent:luis@acme.com:t1', '[]');
    localStorage.setItem('workspace-tabs:luis@acme.com:t1', '{}');
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(localStorage.getItem('workspace-tabs:ana@acme.com:t1')).not.toBeNull();
    const user = userEvent.setup();
    await user.click(menu);
    // The menu's choices come in named groups.
    expect(screen.getByRole('group', { name: t('nav.theme') })).toBeTruthy();
    expect(screen.getByRole('group', { name: t('nav.language') })).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: t('nav.signOut') }));
    await waitFor(() => expect(localStorage.getItem('recent:ana@acme.com:t1')).toBeNull());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(localStorage.getItem('workspace-tabs:ana@acme.com:t1')).toBeNull();
    expect(localStorage.getItem('recent:luis@acme.com:t1')).toBe('[]');
    expect(localStorage.getItem('workspace-tabs:luis@acme.com:t1')).toBe('{}');
  });

  it('goes to the home page of the team another window switched to, instead of keeping the other team’s address', async () => {
    const two: Me = { ...me, teams: [...me.teams, { id: 't2', name: 'Support', organization: 'Acme', role: 'viewer' }] };
    let active = 't1';
    fakeServer({
      'GET /api/me': () => ({ ...two, active_team: active }),
      'GET /api/areas': () => new Fail(409, 'Your active team changed in another window.', 'team.changed'),
    });
    history.replaceState(null, '', '/d/sales');
    render(<App first={Promise.resolve({ me: two })} />);
    await waitFor(() => expect(document.querySelector('nav')).not.toBeNull());
    active = 't2';
    await act(async () => {
      await api.areas().catch(() => undefined);
    });
    await waitFor(() => expect(location.pathname).toBe('/'));
    expect((await screen.findAllByText(t('app.teamChanged'))).length).toBeGreaterThan(0);
  });

  it('keeps the language a page embedded in another site was asked for, whatever the account says', async () => {
    fakeServer({});
    history.replaceState(null, '', '/embed/tok-1?lang=en');
    render(<App first={Promise.resolve({ me: { ...me, user: { ...me.user, language: 'es' } } })} />);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(currentLanguage()).toBe('en');
    expect(localStorage.getItem('language')).toBeNull();
  });

  it('draws a page embedded in another site without asking who is signed in', async () => {
    const server = fakeServer({ 'GET /api/shared/tok-1': () => new Fail(404, 'This link no longer works.', 'share.gone') });
    history.replaceState(null, '', '/embed/tok-1?lang=en');
    render(<App first={Promise.resolve({ anonymous: true })} />);
    await waitFor(() => expect(server.to('GET /api/shared/tok-1')).toHaveLength(1));
    expect(server.to('GET /api/me')).toEqual([]);
    expect(document.querySelector('nav')).toBeNull();
  });

  it('forgets the person who signs out from an invitation meant for someone else', async () => {
    let signedIn = true;
    const server = fakeServer({
      'GET /api/invitations/tok-1': () => ({
        email: 'nina@acme.com',
        kind: 'team',
        role: 'viewer',
        team: 'Sales',
        organization: 'Acme',
        invited_by: 'Luis',
        expires_at: '2026-12-20T00:00:00Z',
        status: 'open',
        account_exists: true,
        sso_required: false,
        signed_in_as: signedIn ? 'ana@acme.com' : null,
      }),
      'POST /api/auth/logout': () => {
        signedIn = false;
        return { ok: true };
      },
      'GET /api/auth/options': () => ({ mail: false, locale: 'en-US', sso: null }),
    });
    history.replaceState(null, '', '/invite/tok-1');
    render(<App first={Promise.resolve({ me })} />);
    await screen.findByText(t('invite.wrongAccount', { current: 'ana@acme.com', email: 'nina@acme.com' }));
    setQueryData(['dashboards', 't1', 'mine'], () => ['Ana’s list']);
    await userEvent.setup().click(screen.getByRole('button', { name: t('nav.signOut') }));
    await waitFor(() => expect(server.to('GET /api/invitations/tok-1')).toHaveLength(2));
    expect(cached(['dashboards', 't1', 'mine'])).toBeUndefined();
  });
});
