import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { Channels } from '../../web/src/pages/AdminChannels';
import { fakeServer } from './fake-server';

/** A team's channels outside the platform, for its leads. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a team’s channels', () => {
  it('say when the organization does not allow them, and offer no form', async () => {
    fakeServer({ 'GET /api/admin/teams/demo/spain/channels': () => ({ allowed: false, channels: [] }) });
    render(<Channels team="demo/spain" />);
    expect(await screen.findByText(t('channels.notAllowed'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('channels.add') })).toBeNull();
  });

  it('add a webhook, show its signing key once, and test a channel', async () => {
    let channels: unknown[] = [];
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/channels': () => ({ allowed: true, channels }),
      'POST /api/admin/teams/demo/spain/channels': () => {
        channels = [{ id: 'c1', name: 'Automation', kind: 'webhook', host: 'hooks.example.com', created_by: 'Ana', last_ok_at: null, last_error: null, events: [] }];
        return { id: 'c1', name: 'Automation', kind: 'webhook', host: 'hooks.example.com', signing_key: 'k'.repeat(43) };
      },
      'POST /api/admin/teams/demo/spain/channels/c1/test': () => ({ ok: false, error: 'answered 404' }),
    });
    render(<Channels team="demo/spain" />);
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: t('channels.col.name') }), 'Automation');
    await user.selectOptions(screen.getByRole('combobox', { name: t('channels.kind') }), 'webhook');
    await user.type(screen.getByRole('textbox', { name: t('channels.url') }), 'https://hooks.example.com/statzy');
    await user.click(screen.getByRole('button', { name: t('channels.add') }));
    expect(await screen.findByText('k'.repeat(43))).toBeTruthy();
    expect(server.requests.find((r) => r.method === 'POST')!.body).toEqual({ name: 'Automation', kind: 'webhook', url: 'https://hooks.example.com/statzy' });
    expect(screen.getByText(`${t('channels.kind.webhook')} · hooks.example.com`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('channels.test') }));
    await waitFor(() => expect(screen.getByText(t('channels.testFailed', { error: 'answered 404' }))).toBeTruthy());
  });

  it('change a channel’s name, address and signing key, keeping it, and show a new key once', async () => {
    const channel = { id: 'c1', name: 'Automation', kind: 'webhook', host: 'hooks.example.com', created_by: 'Ana', last_ok_at: null, last_error: 'answered 404', events: [] };
    let channels: unknown[] = [channel];
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/channels': () => ({ allowed: true, channels }),
      'PUT /api/admin/teams/demo/spain/channels/c1': () => {
        channels = [{ ...channel, name: 'Flows', host: 'flows.example.com', last_error: null }];
        return { id: 'c1', name: 'Flows', kind: 'webhook', host: 'flows.example.com', signing_key: 'n'.repeat(43) };
      },
    });
    render(<Channels team="demo/spain" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `${t('channels.edit')} Automation` }));
    const dialog = await screen.findByRole('dialog', { name: t('channels.editTitle', { name: 'Automation' }) });
    const name = within(dialog).getByRole('textbox', { name: t('channels.col.name') });
    await user.clear(name);
    await user.type(name, 'Flows');
    const address = within(dialog).getByRole('textbox', { name: t('channels.newUrl') });
    expect(address.getAttribute('aria-describedby')).toBeTruthy();
    await user.type(address, 'https://flows.example.com/in');
    await user.click(within(dialog).getByRole('checkbox', { name: t('channels.newKey') }));
    await user.click(within(dialog).getByRole('button', { name: t('common.save') }));
    expect(await screen.findByText('n'.repeat(43))).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.requests.find((r) => r.method === 'PUT')!.body).toEqual({ name: 'Flows', url: 'https://flows.example.com/in', new_key: true, events: [] });
    expect(await screen.findByText(`${t('channels.kind.webhook')} · flows.example.com`)).toBeTruthy();
  });

  it('keep a Slack channel’s key out of its change: only a webhook has one', async () => {
    fakeServer({
      'GET /api/admin/teams/demo/spain/channels': () => ({
        allowed: true,
        channels: [{ id: 'c2', name: 'Sales', kind: 'slack', host: 'hooks.slack.com', created_by: 'Ana', last_ok_at: null, last_error: null, events: [] }],
      }),
    });
    render(<Channels team="demo/spain" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `${t('channels.edit')} Sales` }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('checkbox', { name: t('channels.newKey') })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pick what a channel hears of on its own, grouped by what it is about, and count them in the list', async () => {
    let channels: unknown[] = [{ id: 'c3', name: 'Ops', kind: 'webhook', host: 'hooks.example.com', created_by: 'Ana', last_ok_at: null, last_error: null, events: ['dataset.late'] }];
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/channels': () => ({ allowed: true, channels }),
      'PUT /api/admin/teams/demo/spain/channels/c3': (req) => {
        const events = (req.body as { events: string[] }).events;
        channels = [{ ...(channels[0] as object), events }];
        return { id: 'c3', name: 'Ops', kind: 'webhook', host: 'hooks.example.com', events };
      },
    });
    render(<Channels team="demo/spain" />);
    const user = userEvent.setup();
    expect(await screen.findByText(t('channels.events.count.one', { n: 1 }))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: `${t('channels.edit')} Ops` }));
    const dialog = await screen.findByRole('dialog');
    const data = within(dialog).getByRole('group', { name: t('channels.events.group.data') });
    expect((within(data).getByRole('checkbox', { name: t('channels.event.dataset.late') }) as HTMLInputElement).checked).toBe(true);
    await user.click(within(data).getByRole('checkbox', { name: t('channels.event.dataset.late') }));
    const boards = within(dialog).getByRole('group', { name: t('channels.events.group.dashboards') });
    await user.click(within(boards).getByRole('checkbox', { name: t('channels.event.alert.firing') }));
    await user.click(within(boards).getByRole('checkbox', { name: t('channels.event.dashboard.published') }));
    await user.click(within(dialog).getByRole('button', { name: t('common.save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // In the order the platform lists them, whatever order they were ticked in.
    expect(server.requests.find((r) => r.method === 'PUT')!.body).toEqual({ name: 'Ops', events: ['dashboard.published', 'alert.firing'] });
    expect(await screen.findByText(t('channels.events.count.other', { n: 2 }))).toBeTruthy();
  });
});
