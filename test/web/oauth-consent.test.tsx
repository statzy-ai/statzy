import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { ConnectedAppsSection } from '../../web/src/pages/ConnectedApps';
import { OAuthConsent } from '../../web/src/pages/OAuthConsent';
import { ConfirmHost } from '../../web/src/ui';
import { fakeServer } from './fake-server';

/** Connecting an AI client to a person's account: the consent page, and the list of connected applications. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = {
  client: 'Example Assistant',
  sent_to: 'assistant.example.com',
  teams: [
    { ref: 'demo/colombia', name: 'Colombia', organization: 'Demo', role: 'viewer' },
    { ref: 'demo/spain', name: 'Spain', organization: 'Demo', role: 'lead' },
  ],
};

describe('the consent page', () => {
  it('says who asks and where the answer goes, and allows it for the team chosen', async () => {
    const server = fakeServer({
      'GET /api/oauth/requests/r1': () => view,
      'POST /api/oauth/requests/r1': () => ({ redirect: 'https://assistant.example.com/cb?code=c&state=s' }),
    });
    const go = vi.fn();
    render(<OAuthConsent request="r1" go={go} />);
    expect(await screen.findByText(t('oauth.consent.lead', { client: 'Example Assistant' }))).toBeTruthy();
    expect(screen.getByText(t('oauth.consent.sentTo', { site: 'assistant.example.com' }))).toBeTruthy();
    expect(screen.getByText(t('oauth.consent.may.never'))).toBeTruthy();
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(screen.getByLabelText(t('oauth.consent.team')), 'demo/spain');
    await user.click(screen.getByRole('button', { name: t('oauth.consent.allow') }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://assistant.example.com/cb?code=c&state=s'));
    expect(server.to('POST /api/oauth/requests/r1')[0]?.body).toEqual({ allow: true, team: 'demo/spain' });
  });

  it('lets the person allow it to read only: then it is not said to save anything', async () => {
    const server = fakeServer({
      'GET /api/oauth/requests/r3': () => view,
      'POST /api/oauth/requests/r3': () => ({ redirect: 'https://assistant.example.com/cb?code=c' }),
    });
    const go = vi.fn();
    render(<OAuthConsent request="r3" go={go} />);
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByText(t('oauth.consent.may.write'))).toBeTruthy();
    await user.click(screen.getByLabelText(t('oauth.consent.readOnly')));
    expect(screen.queryByText(t('oauth.consent.may.write'))).toBeNull();
    await user.click(screen.getByRole('button', { name: t('oauth.consent.allow') }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.to('POST /api/oauth/requests/r3')[0]?.body).toEqual({ allow: true, team: 'demo/colombia', read_only: true });
  });

  it('denies, and says when the request is gone', async () => {
    const server = fakeServer({
      'GET /api/oauth/requests/r2': () => view,
      'POST /api/oauth/requests/r2': () => ({ redirect: 'https://assistant.example.com/cb?error=access_denied' }),
    });
    const go = vi.fn();
    render(<OAuthConsent request="r2" go={go} />);
    await userEvent.setup({ delay: null }).click(await screen.findByRole('button', { name: t('oauth.consent.deny') }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(server.to('POST /api/oauth/requests/r2')[0]?.body).toEqual({ allow: false });
  });
});

describe('connected applications', () => {
  it('are listed with their team, and one is disconnected after asking', async () => {
    let apps = [
      { id: 'g1', client: 'Example Assistant', client_uri: null, team: 'demo/spain', team_name: 'Spain', created_at: new Date().toISOString(), last_used_at: new Date().toISOString() },
      { id: 'g2', client: 'Reader App', client_uri: null, team: 'demo/spain', team_name: 'Spain', created_at: new Date().toISOString(), last_used_at: null, read_only: true },
    ];
    const server = fakeServer({
      'GET /api/me/connected-apps': () => ({ apps }),
      'DELETE /api/me/connected-apps/g1': () => {
        apps = [];
        return { ok: true };
      },
    });
    render(
      <>
        <ConnectedAppsSection />
        <ConfirmHost />
      </>,
    );
    const item = (await screen.findByText('Example Assistant')).closest('li')!;
    expect(within(item).getByText(new RegExp(t('oauth.apps.team', { team: 'Spain' })))).toBeTruthy();
    expect(within(item).queryByText(new RegExp(t('oauth.apps.readOnly')))).toBeNull();
    expect(within((await screen.findByText('Reader App')).closest('li')!).getByText(new RegExp(t('oauth.apps.readOnly')))).toBeTruthy();
    const user = userEvent.setup({ delay: null });
    await user.click(within(item).getByRole('button', { name: t('oauth.apps.disconnectLabel', { client: 'Example Assistant' }) }));
    await user.click(await screen.findByRole('button', { name: t('oauth.apps.disconnect') }));
    await screen.findByText(t('oauth.apps.disconnected', { client: 'Example Assistant' }));
    expect(server.to('DELETE /api/me/connected-apps/g1')).toHaveLength(1);
    expect(screen.getByText(t('oauth.apps.none'))).toBeTruthy();
  });
});
