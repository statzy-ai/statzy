import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TeamAdmin } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { ConnectionCard } from '../../web/src/pages/AdminTeam';
import { NewConnection } from '../../web/src/pages/NewConnection';
import { fakeServer } from './fake-server';

/** A database user that can do more than read is said before its connection is saved, and beside it for as long as it can. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wide: TeamAdmin['connections'][number] = {
  name: 'replica',
  kind: 'clickhouse',
  url: 'http://10.0.0.5:8123',
  username: 'admin',
  databases: ['sales'],
  powers: ['write', 'outside'],
  timeout_s: 60,
  max_rows: 10000,
  max_concurrent: 4,
  datasets: 0,
  health: { status: 'ok', last_ok_at: null, last_error_at: null, last_error: null, queries_24h: 0, errors_24h: 0, median_ms_24h: null },
  access: [],
  agent: null,
};
const words = (...powers: ('write' | 'outside' | 'system')[]) => t('team.conn.powers.body', { list: powers.map((p) => t(`team.conn.powers.${p}`)).join(' and ') });

describe('a database user that can do more than read', () => {
  it('is said beside its connection, and a test asks again', async () => {
    const server = fakeServer({ 'POST /api/admin/teams/acme/sales/connections/replica/test': () => ({ ok: true, missing: [], extra: [] }) });
    const reload = vi.fn(async () => {});
    const card = (conn: typeof wide) => <ConnectionCard team="acme/sales" conn={conn} areas={[]} agents={[]} reload={reload} setNotice={vi.fn()} />;
    const { rerender } = render(card(wide));
    expect(screen.getByText(t('team.conn.powers.title'))).toBeTruthy();
    expect(screen.getByText(words('write', 'outside'))).toBeTruthy();
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('team.conn.test') }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(server.to('POST /api/admin/teams/acme/sales/connections/replica/test')).toHaveLength(1);
    // Its server now says it only reads: the warning goes.
    rerender(card({ ...wide, powers: [] }));
    expect(screen.queryByText(t('team.conn.powers.title'))).toBeNull();
  });

  it('is said when the credential is checked, before anything is saved; not when its server does not tell', async () => {
    let powers: string[] | null = ['system'];
    fakeServer({ 'POST /api/admin/teams/acme/sales/connections/check': () => ({ databases: ['sales'], powers }) });
    render(<NewConnection team="acme/sales" onDone={vi.fn()} onCancel={vi.fn()} />);
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByLabelText(t('team.conn.name')), 'replica');
    await user.type(screen.getByLabelText(new RegExp(`^${t('team.conn.url')}`)), 'http://10.0.0.5:8123');
    await user.type(screen.getByLabelText(t('team.conn.user')), 'reader');
    await user.type(screen.getByLabelText(t('team.conn.password')), 'x');
    await user.click(screen.getByRole('button', { name: t('team.conn.check') }));
    expect(await screen.findByText(words('system'))).toBeTruthy();
    powers = null;
    await user.type(screen.getByLabelText(t('team.conn.password')), 'y');
    await user.click(screen.getByRole('button', { name: t('team.conn.check') }));
    await screen.findByText(t('team.conn.reaches', { n: 1 }));
    expect(screen.queryByText(t('team.conn.powers.title'))).toBeNull();
  });
});
