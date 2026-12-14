import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DashboardAccess } from '../../../web/src/api';
import { t } from '../../../web/src/i18n';
import { AccessPanel } from '../../../web/src/pages/dashboard/AccessPanel';
import { PublishPopover } from '../../../web/src/pages/dashboard/PublishPopover';
import { Fail, fakeServer } from '../fake-server';
import { dashboard } from './fixtures';
import { clearQueries } from '../../../web/src/lib/query';

/** Who sees and edits a dashboard, and publishing it for an area. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const access = (over: Partial<DashboardAccess> = {}): DashboardAccess => ({
  name: 'campaigns',
  visibility: 'area',
  edit_policy: 'role',
  area: { id: 'a1', name: 'Marketing' },
  owner: 'Marta',
  mine: true,
  published: true,
  members: [
    { email: 'marta@demo.com', name: 'Marta', role: 'editor', owner: true, in_area: true, grant: null, sees: true, edits: true },
    { email: 'rosa@demo.com', name: 'Rosa', role: 'viewer', owner: false, in_area: true, grant: null, sees: true, edits: false },
    { email: 'pablo@demo.com', name: 'Pablo', role: 'editor', owner: false, in_area: false, grant: null, sees: false, edits: false },
  ],
  ...over,
});

const row = (name: string) => screen.getByText(name).closest('tr')!;

describe('AccessPanel', () => {
  it('names the owner of a private dashboard managed by someone else, and says when nothing is published', async () => {
    const server = fakeServer({ 'GET /api/dashboards/campaigns/access': () => access({ visibility: 'private', area: null, mine: false }) });
    const { unmount } = render(<AccessPanel name="campaigns" onChanged={() => {}} />);
    await screen.findByText(t('access.audience.privateOf', { owner: 'Marta' }));
    expect(screen.queryByText(t('access.audience.private'))).toBeNull();
    unmount();
    // Another visit, after the answer kept for the panel is forgotten.
    clearQueries();
    server.routes['GET /api/dashboards/campaigns/access'] = () => access({ visibility: 'private', area: null, published: false });
    render(<AccessPanel name="campaigns" onChanged={() => {}} />);
    await screen.findByText(t('access.audience.unpublished'));
  });

  it('shows who it is for and what each member can do, and why', async () => {
    fakeServer({ 'GET /api/dashboards/campaigns/access': () => access() });
    render(<AccessPanel name="campaigns" onChanged={() => {}} />);
    await screen.findByText(t('access.audience.area', { area: 'Marketing' }));
    expect(within(row('Marta')).getByText(t('access.edits'))).toBeTruthy();
    expect(within(row('Rosa')).getByText(t('access.sees'))).toBeTruthy();
    expect(within(row('Rosa')).getByText(`· ${t('access.why.area')}`)).toBeTruthy();
    expect(within(row('Pablo')).getByText(t('access.none'))).toBeTruthy();
    // The owner needs no grant; the others have a choice, and nothing changed yet.
    expect(within(row('Marta')).queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('radio', { name: t('access.policy.roleArea') })).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: t('access.save') })).toHaveProperty('disabled', true);
  });

  it('grants access to people and keeps editing to those listed', async () => {
    const onChanged = vi.fn();
    const server = fakeServer({
      'GET /api/dashboards/campaigns/access': () => access(),
      'PUT /api/dashboards/campaigns/access': () =>
        access({
          edit_policy: 'listed',
          members: access().members.map((m) =>
            m.email === 'pablo@demo.com' ? { ...m, grant: 'view', sees: true } : m.email === 'rosa@demo.com' ? { ...m, grant: 'edit', edits: true } : m,
          ),
        }),
    });
    render(<AccessPanel name="campaigns" onChanged={onChanged} />);
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(await screen.findByRole('combobox', { name: t('access.grantFor', { name: 'Pablo' }) }), 'view');
    await user.selectOptions(screen.getByRole('combobox', { name: t('access.grantFor', { name: 'Rosa' }) }), 'edit');
    await user.click(screen.getByRole('radio', { name: t('access.policy.listed') }));
    await user.click(screen.getByRole('button', { name: t('access.save') }));
    await screen.findByText(t('access.saved'));
    expect(server.to('PUT /api/dashboards/campaigns/access')[0]!.body).toEqual({
      edit_policy: 'listed',
      grants: [
        { email: 'rosa@demo.com', can_edit: true },
        { email: 'pablo@demo.com', can_edit: false },
      ],
      // What it was when read: changed by someone else since, the server says so rather than overwrite it.
      before: { edit_policy: 'role', grants: [] },
    });
    expect(within(row('Pablo')).getByText(`· ${t('access.why.granted')}`)).toBeTruthy();
    expect(within(row('Rosa')).getByText(t('access.edits'))).toBeTruthy();
    expect(onChanged).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: t('access.save') })).toHaveProperty('disabled', true);
  });

  it('says why it could not save', async () => {
    fakeServer({
      'GET /api/dashboards/campaigns/access': () => access(),
      'PUT /api/dashboards/campaigns/access': () => new Fail(400, 'Not members of this team: eva@demo.com.'),
    });
    render(<AccessPanel name="campaigns" onChanged={() => {}} />);
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(await screen.findByRole('combobox', { name: t('access.grantFor', { name: 'Pablo' }) }), 'edit');
    await user.click(screen.getByRole('button', { name: t('access.save') }));
    expect((await screen.findByRole('alert')).textContent).toContain('Not members of this team');
    expect(screen.queryByText(t('access.saved'))).toBeNull();
  });
});

describe('publishing for an area', () => {
  it('offers the area when the dashboard is in one, and publishes for it', async () => {
    const server = fakeServer({ 'POST /api/dashboards/sales/publish': () => ({}) });
    const dash = dashboard({ published: false, version: { kind: 'draft', number: 2 }, area: { id: 'a1', name: 'Marketing' }, can_publish_area: true });
    render(<PublishPopover name="sales" dash={dash} team="Spain" assumptions={0} onPublished={() => {}} onStale={() => {}} />);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('dash.publish') }));
    const dialog = screen.getByRole('dialog');
    // Widest first: the team is picked, the area is a choice.
    expect(within(dialog).getByRole('radio', { name: t('dash.publish.team', { team: 'Spain' }) })).toHaveProperty('checked', true);
    await user.click(within(dialog).getByRole('radio', { name: t('dash.publish.area', { area: 'Marketing' }) }));
    await user.click(within(dialog).getByRole('button', { name: t('dash.publish.confirm') }));
    await waitFor(() => expect(server.to('POST /api/dashboards/sales/publish')).toHaveLength(1));
    expect(server.to('POST /api/dashboards/sales/publish')[0]!.body).toEqual({ visibility: 'area', version: 2 });
  });

  it('does not offer it to a dashboard outside an area', async () => {
    fakeServer({});
    render(<PublishPopover name="sales" dash={dashboard({ published: false, version: { kind: 'draft', number: 2 } })} team="Spain" assumptions={0} onPublished={() => {}} onStale={() => {}} />);
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('dash.publish') }));
    expect(screen.queryByRole('radio', { name: /area/i })).toBeNull();
  });

  it('shows what someone else set meanwhile rather than overwrite it, and reads it again when published for others', async () => {
    let current = access();
    const server = fakeServer({
      'GET /api/dashboards/campaigns/access': () => current,
      'PUT /api/dashboards/campaigns/access': () => {
        current = access({ edit_policy: 'listed' });
        return new Fail(400, 'Someone changed who has access to this dashboard since you opened it.', 'dashboard.access_stale');
      },
    });
    const { rerender } = render(<AccessPanel name="campaigns" readFor="1:area" onChanged={() => {}} />);
    const user = userEvent.setup({ delay: null });
    await user.selectOptions(await screen.findByRole('combobox', { name: t('access.grantFor', { name: 'Pablo' }) }), 'view');
    await user.click(screen.getByRole('button', { name: t('access.save') }));
    await screen.findByText('Someone changed who has access to this dashboard since you opened it.');
    await waitFor(() => expect(screen.getByRole('radio', { name: t('access.policy.listed') })).toHaveProperty('checked', true));
    expect((screen.getByRole('combobox', { name: t('access.grantFor', { name: 'Pablo' }) }) as HTMLSelectElement).value).toBe('none');
    expect(server.to('GET /api/dashboards/campaigns/access')).toHaveLength(2);
    rerender(<AccessPanel name="campaigns" readFor="2:area" onChanged={() => {}} />);
    await waitFor(() => expect(server.to('GET /api/dashboards/campaigns/access')).toHaveLength(3));
  });
});
