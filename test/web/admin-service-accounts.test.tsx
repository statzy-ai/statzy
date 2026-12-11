import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { ServiceAccounts } from '../../web/src/pages/AdminServiceAccounts';
import { ConfirmHost } from '../../web/src/ui';
import { fakeServer } from './fake-server';

/** A team's service accounts, for its leads: made with a role and areas, and given tokens shown once. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const AREAS = [
  { id: 'north', name: 'North', members: [], dashboards: 0 },
  { id: 'south', name: 'South', members: [], dashboards: 0 },
];
const BASE = '/api/admin/teams/demo/spain/service-accounts';

describe('a team’s service accounts', () => {
  it('are made with a name, a role and areas, and open on their tokens to give the first one, shown once', async () => {
    let accounts: unknown[] = [];
    const account = { id: 's1', name: 'Nightly export', role: 'editor', areas: ['south'], created_at: '2026-12-01T00:00:00.000Z', tokens: [] as unknown[] };
    const server = fakeServer({
      [`GET ${BASE}`]: () => ({ accounts, max_days: null }),
      [`POST ${BASE}`]: () => {
        accounts = [account];
        return account;
      },
      [`POST ${BASE}/s1/tokens`]: () => {
        account.tokens = [{ prefix: 'pt_abcdefgh', name: 'Nightly export', scope: 'api', read_only: false, created_at: '2026-12-01T00:00:00.000Z', last_used_at: null, expires_at: '2027-03-01T00:00:00.000Z' }];
        return { token: 'pt_' + 's'.repeat(40), prefix: 'pt_abcdefgh', expires_at: '2027-03-01T00:00:00.000Z', scope: 'api', read_only: false, account: 'Nightly export', mcp_url: 'http://x/mcp', api_url: 'http://x/api/v1' };
      },
    });
    render(<ServiceAccounts team="demo/spain" areas={AREAS} />);
    const user = userEvent.setup();
    expect(await screen.findByText(t('service.intro'))).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: t('service.col.name') }), 'Nightly export');
    await user.selectOptions(screen.getByRole('combobox', { name: t('service.roleLabel') }), 'editor');
    await user.click(screen.getByRole('checkbox', { name: 'South' }));
    await user.click(screen.getByRole('button', { name: t('service.add') }));
    expect(server.requests.find((r) => r.method === 'POST')!.body).toEqual({ name: 'Nightly export', role: 'editor', areas: ['south'] });

    // Made to be used: its tokens open, with none yet.
    const dialog = await screen.findByRole('dialog', { name: t('service.tokensTitle', { name: 'Nightly export' }) });
    expect(within(dialog).getByText(t('service.noTokens'))).toBeTruthy();
    // For the read API, the read-only box is not offered: those tokens only read anyway.
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: t('connect.create') }));
    expect(await within(dialog).findByText('pt_' + 's'.repeat(40))).toBeTruthy();
    expect(within(dialog).getByText(t('connect.copyNow'))).toBeTruthy();
    expect(within(dialog).getByText(t('service.tokenUse', { url: 'http://x/api/v1' }))).toBeTruthy();
    expect(server.requests.find((r) => r.method === 'POST' && r.path.endsWith('/tokens'))!.body).toEqual({ name: 'Nightly export', expires_days: 90, scope: 'api', read_only: false });
    await waitFor(() => expect(within(dialog).getByText('pt_abcdefgh…')).toBeTruthy());

    await user.click(within(dialog).getByRole('button', { name: t('common.close') }));
    expect(screen.getByText(`${t('role.editor')} · South`)).toBeTruthy();
  });

  it('give the assistant a token that only reads, within the organization’s limit', async () => {
    const account = { id: 's1', name: 'Agent', role: 'viewer', areas: [], created_at: '2026-12-01T00:00:00.000Z', tokens: [] };
    const server = fakeServer({
      [`GET ${BASE}`]: () => ({ accounts: [account], max_days: 30 }),
      [`POST ${BASE}/s1/tokens`]: () => ({ token: 'pt_' + 'm'.repeat(40), prefix: 'pt_mmmmmmmm', expires_at: null, scope: 'mcp', read_only: true, account: 'Agent', mcp_url: 'http://x/mcp', api_url: 'http://x/api/v1' }),
    });
    render(<ServiceAccounts team="demo/spain" areas={AREAS} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('service.tokensButton') }));
    const dialog = await screen.findByRole('dialog', { name: t('service.tokensTitle', { name: 'Agent' }) });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: t('service.tokenKind') }), 'mcp');
    expect((within(dialog).getByRole('checkbox', { name: t('connect.readOnly') }) as HTMLInputElement).checked).toBe(true);
    const expiry = within(dialog).getByRole('combobox', { name: t('connect.expiry') });
    expect(within(expiry).getAllByRole('option').map((o) => (o as HTMLOptionElement).value)).toEqual(['30']);
    expect(within(dialog).getByText(t('service.expiryLimited', { days: 30 }))).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: t('connect.create') }));
    expect(await within(dialog).findByText(t('service.tokenUse', { url: 'http://x/mcp' }))).toBeTruthy();
    expect(server.requests.find((r) => r.method === 'POST')!.body).toEqual({ name: 'Agent', expires_days: 30, scope: 'mcp', read_only: true });
  });

  it('are changed and deleted, after asking', async () => {
    let accounts: unknown[] = [{ id: 's1', name: 'Agent', role: 'viewer', areas: ['north'], created_at: '2026-12-01T00:00:00.000Z', tokens: [] }];
    const server = fakeServer({
      [`GET ${BASE}`]: () => ({ accounts, max_days: null }),
      [`PATCH ${BASE}/s1`]: () => ({}),
      [`DELETE ${BASE}/s1`]: () => {
        accounts = [];
        return { name: 'Agent' };
      },
    });
    render(<ServiceAccounts team="demo/spain" areas={AREAS} />);
    render(<ConfirmHost />);
    const user = userEvent.setup();
    expect(await screen.findByText(`${t('role.viewer')} · North`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: `${t('service.edit')} Agent` }));
    const dialog = await screen.findByRole('dialog', { name: t('service.editTitle', { name: 'Agent' }) });
    await user.click(within(dialog).getByRole('checkbox', { name: 'North' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'South' }));
    await user.click(within(dialog).getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.requests.find((r) => r.method === 'PATCH')!.body).toEqual({ name: 'Agent', role: 'viewer', areas: ['south'] });

    await user.click(screen.getByRole('button', { name: `${t('common.delete')} Agent` }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(t('service.deleteConfirm', { name: 'Agent' }))).toBeTruthy();
    await user.click(within(confirm).getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(server.requests.some((r) => r.method === 'DELETE')).toBe(true));
    expect(await screen.findByText(t('service.total.other', { n: 0 }))).toBeTruthy();
  });
});
