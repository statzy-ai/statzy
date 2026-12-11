import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InstallationAdmin, Me, OrganizationAdmin, TeamAdmin } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { AdminHome } from '../../web/src/pages/AdminHome';
import { AdminOrganization } from '../../web/src/pages/AdminOrganization';
import { TeamRegionForm } from '../../web/src/pages/AdminTeam';
import { Fail, fakeServer } from './fake-server';

/** The admin pages around people: the installation's list of them, an organization's teams and admins, and a team's region. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('the installation’s people', () => {
  const me = { user: { email: 'root@demo.com', name: 'Root' }, admin: { installation: true, organizations: [], teams: [] }, teams: [] } as unknown as Me;
  const installation: InstallationAdmin = {
    mail: false,
    organizations: [],
    people: [{ email: 'ana@demo.com', name: 'Ana Ruiz', installation_admin: false, active: true, teams: ['Sales'], admin_of: [] }],
  };

  it('ask before making a password link, which ends the earlier ones, and the link can be put away', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    const server = fakeServer({
      'GET /api/admin/installation': () => installation,
      'POST /api/admin/people/reset-link': () => ({ email: 'ana@demo.com', url: 'https://statzy.example/reset/abc', expires_at: '2026-12-12T10:00:00Z' }),
    });
    render(<AdminHome me={me} />);
    const user = userEvent.setup({ delay: null });
    const button = await screen.findByRole('button', { name: t('app.actionOn', { action: t('admin.resetLink'), item: 'ana@demo.com' }) });
    await user.click(button);
    expect(confirm).toHaveBeenCalledWith(t('admin.resetLink.confirm', { name: 'Ana Ruiz', email: 'ana@demo.com' }));
    expect(server.to('POST /api/admin/people/reset-link')).toHaveLength(0);
    await user.click(button);
    expect(await screen.findByText('https://statzy.example/reset/abc')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('common.dismiss') }));
    expect(screen.queryByText('https://statzy.example/reset/abc')).toBeNull();
  });
});

describe('an organization’s page', () => {
  const org = (over: Partial<OrganizationAdmin> = {}) =>
    ({
      id: 'demo',
      name: 'Demo',
      mail: false,
      admins: [{ email: 'ana@demo.com', name: 'Ana' }],
      invitations: [],
      teams: [{ id: 'sales', name: 'Sales', members: 3, leads: ['Ana'] }],
      share_links: true,
      channels: true,
      usage_names: false,
      active_share_links: 0,
      delivery_domains: [],
      outside_recipients: 0,
      design_systems: [],
      sso: null,
      sso_redirect_uri: 'http://localhost/api/auth/sso/callback',
      sso_service_provider: {},
      ...over,
    }) as OrganizationAdmin;

  it('keeps its only admin: no Remove, an ⓘ that says why', async () => {
    fakeServer({ 'GET /api/admin/orgs/demo': () => org() });
    render(<AdminOrganization org="demo" me="ana@demo.com" onChanged={async () => undefined} />);
    const admins = await screen.findByRole('region', { name: t('org.admins') });
    expect(within(admins).queryByRole('button', { name: `${t('common.remove')} Ana` })).toBeNull();
    expect(within(admins).getByRole('button', { name: t('common.moreAbout', { name: 'Ana' }) })).toBeTruthy();
  });

  it('asks more plainly when an admin removes themselves', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fakeServer({ 'GET /api/admin/orgs/demo': () => org({ admins: [{ email: 'ana@demo.com', name: 'Ana' }, { email: 'luis@demo.com', name: 'Luis' }] }) });
    render(<AdminOrganization org="demo" me="ana@demo.com" onChanged={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: `${t('common.remove')} Luis` }));
    expect(confirm).toHaveBeenLastCalledWith(t('org.confirmRemoveAdmin', { name: 'Luis', organization: 'Demo' }));
    await user.click(screen.getByRole('button', { name: `${t('common.remove')} Ana` }));
    expect(confirm).toHaveBeenLastCalledWith(t('org.confirmRemoveSelf', { organization: 'Demo' }));
  });

  it('says what failed beside the form that failed', async () => {
    fakeServer({
      'GET /api/admin/orgs/demo': () => org(),
      'POST /api/admin/orgs/demo/teams': () => new Fail(400, 'A team with this id exists already.', 'team.exists'),
    });
    render(<AdminOrganization org="demo" me="ana@demo.com" onChanged={async () => undefined} />);
    const user = userEvent.setup({ delay: null });
    const teams = await screen.findByRole('region', { name: t('org.teams') });
    await user.type(within(teams).getByLabelText(t('org.newTeam')), 'Sales');
    await user.click(within(teams).getByRole('button', { name: t('common.create') }));
    expect(await within(teams).findByText('A team with this id exists already.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: t('org.admins') })).queryByText('A team with this id exists already.')).toBeNull();
  });
});

describe('a team’s region', () => {
  const data = {
    region: { currency: null, time_zone: null, locale: null },
    region_defaults: { currency: 'EUR', time_zone: 'Europe/Madrid', locale: 'es-ES' },
  } as unknown as TeamAdmin;

  it('suggests currencies, time zones and locales, and shows what was kept after saving', async () => {
    const server = fakeServer({
      'PUT /api/admin/teams/demo/sales/region': () => ({ currency: 'COP', time_zone: 'America/Bogota', locale: 'es-CO' }),
    });
    const reload = vi.fn(async () => undefined);
    render(<TeamRegionForm team="demo/sales" data={data} reload={reload} />);
    const user = userEvent.setup({ delay: null });
    const fields = [t('team.currency.label'), t('team.region.timeZone'), t('team.region.locale')].map((label) => screen.getByLabelText(label) as HTMLInputElement);
    // Each field's list of suggestions is there, in the page.
    for (const field of fields) expect(document.getElementById(field.getAttribute('list') ?? '')?.tagName).toBe('DATALIST');
    await user.type(fields[0]!, 'cop');
    await user.type(fields[1]!, 'America/Bogota');
    await user.type(fields[2]!, 'es-co');
    await user.click(screen.getByRole('button', { name: t('team.currency.save') }));
    await screen.findByText(t('team.region.saved'));
    expect(server.to('PUT /api/admin/teams/demo/sales/region')[0]!.body).toEqual({ currency: 'COP', time_zone: 'America/Bogota', locale: 'es-co' });
    // The server wrote the locale its own way: the field shows it, as the saved value read again does.
    expect(fields[2]!.value).toBe('es-CO');
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });
});
