import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GettingStartedStatus } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { GettingStarted } from '../../web/src/pages/GettingStarted';
import { setStorageUser } from '../../web/src/shell';
import { fakeServer } from './fake-server';

/** Getting started, once the team has a dashboard: a line with what is left, and who hid it. */

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const status = (over: Partial<GettingStartedStatus> = {}): GettingStartedStatus => ({
  team: 'demo/spain',
  organization: 'demo',
  connection: false,
  ai: true,
  dashboard: true,
  can_connect: false,
  can_set_ai: false,
  can_import: true,
  ...over,
});

describe('GettingStarted, as a line', () => {
  it('offers a member who imports files but connects nothing the file or the sample data', async () => {
    fakeServer({ 'GET /api/getting-started': () => status() });
    render(<GettingStarted />);
    expect(await screen.findByText(t('start.connection.fileHint'))).toBeTruthy();
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('start.connection.fileGo') }));
    expect(screen.getByRole('button', { name: t('start.ai.close') })).toBeTruthy();
  });

  it('stays hidden for the person who hid it, not for the next one at the same browser', async () => {
    fakeServer({ 'GET /api/getting-started': () => status() });
    setStorageUser('ana@demo.com');
    const first = render(<GettingStarted />);
    await userEvent.setup({ delay: null }).click(await screen.findByRole('button', { name: t('start.hide') }));
    first.unmount();
    setStorageUser('luis@demo.com');
    render(<GettingStarted />);
    expect(await screen.findByText(t('start.connection.fileHint'))).toBeTruthy();
  });
});
