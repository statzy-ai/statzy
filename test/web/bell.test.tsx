import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Bell, notificationText } from '../../web/src/Bell';
import { t } from '../../web/src/i18n';
import { formatDay } from '../../web/src/ui';
import { fakeServer } from './fake-server';

/** The bell in the top bar: its count, its notifications by day, each leading where it happened. */

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const now = new Date().toISOString();
const items = [
  { id: '00000000-0000-0000-0000-000000000001', kind: 'comment.mention', subject: { href: '/d/sales?comments=t1', who: 'Ana', title: 'Sales', block: 'Summary' }, created_at: now, read: false, team: 'demo/spain' },
  { id: '00000000-0000-0000-0000-000000000002', kind: 'dataset.late', subject: { href: '/data/dataset/orders', dataset: 'orders', newest: '2026-12-01' }, created_at: '2026-11-20T10:00:00Z', read: true, team: 'demo/spain' },
];

describe('the bell', () => {
  it('counts what is unread, lists it by day in the person’s words, and leads where it happened', async () => {
    const server = fakeServer({
      'GET /api/notifications': () => ({ items, unread: 1 }),
      'POST /api/notifications/read': () => ({ unread: 0 }),
    });
    render(<Bell unread={1} activeTeam="demo/spain" />);
    const button = screen.getByRole('button', { name: t('notif.titleUnread', { n: 1 }) });
    expect(button.textContent).toContain('1');
    const user = userEvent.setup({ delay: null });
    await user.click(button);
    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText(t('notif.comment.mention', { who: 'Ana', title: 'Sales' }))).toBeTruthy();
    expect(within(panel).getByText(t('notif.dataset.late', { dataset: 'orders', newest: formatDay('2026-12-01') }))).toBeTruthy();
    expect(within(panel).getByText(t('notif.today'))).toBeTruthy();
    await user.click(within(panel).getByText(t('notif.comment.mention', { who: 'Ana', title: 'Sales' })));
    await waitFor(() => expect(server.to('POST /api/notifications/read')[0]!.body).toEqual({ ids: ['00000000-0000-0000-0000-000000000001'] }));
    expect(window.location.pathname + window.location.search).toBe('/d/sales?comments=t1');
    await waitFor(() => expect(screen.getByRole('button', { name: t('notif.title') })).toBeTruthy());
  });

  it('marks all read, and turns a kind off', async () => {
    const server = fakeServer({
      'GET /api/notifications': () => ({ items, unread: 1 }),
      'POST /api/notifications/read': () => ({ unread: 0 }),
      'GET /api/notifications/prefs': () => ({ kinds: [{ kind: 'comment.mention', in_app: true }, { kind: 'dataset.late', in_app: true }] }),
      'PUT /api/notifications/prefs': () => ({ kinds: [{ kind: 'comment.mention', in_app: true }, { kind: 'dataset.late', in_app: false }] }),
    });
    render(<Bell unread={1} activeTeam="demo/spain" />);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('notif.titleUnread', { n: 1 }) }));
    await user.click(await screen.findByRole('button', { name: t('notif.readAll') }));
    await waitFor(() => expect(server.to('POST /api/notifications/read')[0]!.body).toEqual({ all: true }));
    await user.click(screen.getByRole('button', { name: t('notif.choose') }));
    const late = await screen.findByRole('switch', { name: t('notif.kind.dataset.late') });
    await user.click(late);
    await waitFor(() => expect(server.to('PUT /api/notifications/prefs')[0]!.body).toEqual({ kind: 'dataset.late', in_app: false }));
  });

  it('turns the emails of comments off apart from the bell', async () => {
    const server = fakeServer({
      'GET /api/notifications': () => ({ items: [], unread: 0 }),
      'GET /api/notifications/prefs': () => ({ kinds: [{ kind: 'comment.mention', in_app: true, email: true }, { kind: 'dataset.late', in_app: true }] }),
      'PUT /api/notifications/prefs': () => ({ kinds: [{ kind: 'comment.mention', in_app: true, email: false }, { kind: 'dataset.late', in_app: true }] }),
    });
    render(<Bell unread={0} activeTeam="demo/spain" />);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('notif.title') }));
    await user.click(await screen.findByRole('button', { name: t('notif.choose') }));
    // Only the kinds that come by email have the second switch.
    const email = await screen.findAllByRole('switch', { name: t('notif.byEmail') });
    expect(email).toHaveLength(1);
    await user.click(email[0]!);
    await waitFor(() => expect(server.to('PUT /api/notifications/prefs')[0]!.body).toEqual({ kind: 'comment.mention', email: false }));
    await waitFor(() => expect((screen.getByRole('switch', { name: t('notif.byEmail') }) as HTMLInputElement).getAttribute('aria-checked')).toBe('false'));
  });

  it('words a schedule that stopped by what it is', () => {
    expect(notificationText({ kind: 'schedule.paused', subject: { href: '/x', what: 'delivery', title: 'Sales' } })).toBe(t('notif.schedule.paused', { what: t('notif.what.delivery'), title: 'Sales' }));
  });
});

describe('pushes on this device', () => {
  const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1';
  /** A browser that can take pushes: its service worker container, its push manager and its permission. */
  function pushBrowser(answer: NotificationPermission) {
    let sub: { endpoint: string; options: { applicationServerKey: ArrayBuffer }; toJSON(): unknown; unsubscribe(): Promise<boolean> } | null = null;
    let registered = false;
    const pushManager = {
      getSubscription: vi.fn(async () => sub),
      subscribe: vi.fn(async (o: { applicationServerKey: Uint8Array }) => {
        sub = {
          endpoint: ENDPOINT,
          options: { applicationServerKey: o.applicationServerKey.slice().buffer },
          toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'P', auth: 'A' } }),
          unsubscribe: async () => {
            sub = null;
            return true;
          },
        };
        return sub;
      }),
    };
    const reg = { active: {}, pushManager };
    const worker = {
      register: vi.fn(async () => {
        registered = true;
        return reg;
      }),
      getRegistration: vi.fn(async () => (registered ? reg : undefined)),
    };
    Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
    vi.stubGlobal('PushManager', function PushManager() {});
    const notification = {
      permission: 'default' as NotificationPermission,
      requestPermission: vi.fn(async () => {
        notification.permission = answer;
        return answer;
      }),
    };
    vi.stubGlobal('Notification', notification);
    return { worker, pushManager };
  }

  afterEach(() => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  const prefs = (push: boolean) => ({ kinds: [{ kind: 'comment.mention', in_app: true, email: true, push }, { kind: 'dataset.late', in_app: true }] });

  async function openSettings() {
    render(<Bell unread={0} activeTeam="demo/spain" />);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('notif.title') }));
    await user.click(await screen.findByRole('button', { name: t('notif.choose') }));
    return user;
  }

  it('turns them on: the browser asks, subscribes with the installation’s key, and the server keeps it; then each kind can go without', async () => {
    const browser = pushBrowser('granted');
    const server = fakeServer({
      'GET /api/notifications': () => ({ items: [], unread: 0 }),
      'GET /api/notifications/prefs': () => prefs(true),
      'PUT /api/notifications/prefs': () => prefs(false),
      'GET /api/push': () => ({ key: 'BAECAw', devices: 0 }),
      'POST /api/push/subscriptions': () => ({ devices: 1 }),
    });
    const user = await openSettings();
    const device = await screen.findByRole('switch', { name: t('notif.push.device') });
    expect(device.getAttribute('aria-checked')).toBe('false');
    expect(document.getElementById(device.getAttribute('aria-describedby')!)!.textContent).toBe(t('notif.push.deviceHint'));
    // Off on this device: no kind offers its push yet.
    expect(screen.queryByRole('switch', { name: t('notif.byPush') })).toBeNull();
    await user.click(device);
    await waitFor(() => expect(device.getAttribute('aria-checked')).toBe('true'));
    expect(browser.worker.register).toHaveBeenCalledWith('/sw.js', { scope: '/push/' });
    expect(Array.from(browser.pushManager.subscribe.mock.calls[0]![0].applicationServerKey)).toEqual([4, 1, 2, 3]);
    expect(server.to('POST /api/push/subscriptions')[0]!.body).toEqual({ endpoint: ENDPOINT, keys: { p256dh: 'P', auth: 'A' } });
    const push = screen.getByRole('switch', { name: t('notif.byPush') });
    await user.click(push);
    await waitFor(() => expect(server.to('PUT /api/notifications/prefs')[0]!.body).toEqual({ kind: 'comment.mention', push: false }));
  });

  it('says so when the person refuses them, and when the browser cannot take them', async () => {
    pushBrowser('denied');
    const server = fakeServer({
      'GET /api/notifications': () => ({ items: [], unread: 0 }),
      'GET /api/notifications/prefs': () => prefs(true),
      'GET /api/push': () => ({ key: 'BAECAw', devices: 0 }),
    });
    const user = await openSettings();
    await user.click(await screen.findByRole('switch', { name: t('notif.push.device') }));
    expect(await screen.findAllByText(t('notif.push.denied'))).not.toHaveLength(0);
    expect(server.to('POST /api/push/subscriptions')).toHaveLength(0);
  });

  it('says a browser without pushes cannot take them, and how a phone can', async () => {
    fakeServer({
      'GET /api/notifications': () => ({ items: [], unread: 0 }),
      'GET /api/notifications/prefs': () => prefs(true),
    });
    await openSettings();
    expect(await screen.findByText(t('notif.push.unsupported'))).toBeTruthy();
    expect(screen.queryByRole('switch', { name: t('notif.push.device') })).toBeNull();
  });
});

describe('an alert in the bell', () => {
  it('says what fired on which dashboard', () => {
    expect(notificationText({ kind: 'alert.fired', subject: { href: '/d/sales', title: 'Sales', sentence: 'Revenue fell by more than 10%' } })).toBe(
      t('notif.alert.fired', { title: 'Sales', sentence: 'Revenue fell by more than 10%' }),
    );
  });
});
