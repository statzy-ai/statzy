import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmHost } from '../../web/src/ui';
import type { PluginsAdmin } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { PluginsSetting } from '../../web/src/pages/AdminPlugins';
import { fakeServer } from './fake-server';

/** The installation's plugins, for its admins. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const plugins = (over: Partial<PluginsAdmin> = {}): PluginsAdmin => ({
  installed: [],
  pending: [],
  gallery: null,
  server_plugins: [],
  ...over,
});

const installed = (over: Partial<PluginsAdmin['installed'][number]> = {}): PluginsAdmin['installed'][number] => ({
  name: 'dials',
  version: '1.0.0',
  title: 'Dials',
  description: 'Gauges.',
  source: 'installed',
  adds: [],
  server: false,
  server_runs: false,
  removed: false,
  next_version: null,
  ...over,
});

describe('PluginsSetting', () => {
  it('removes a plugin after asking, says so, and that it goes at the next start', async () => {
    let removed = false;
    const server = fakeServer({
      'GET /api/admin/plugins': () => plugins({ installed: [installed({ removed }), installed({ name: 'maps', title: 'Maps', next_version: '2.0.0' })] }),
      'DELETE /api/admin/plugins/dials': () => {
        removed = true;
        return { ok: true };
      },
    });
    render(
      <>
        <PluginsSetting />
        <ConfirmHost />
      </>,
    );
    const user = userEvent.setup({ delay: null });
    // Another version on disk loads at the next start.
    expect(await screen.findByText(t('plugins.restart.updated', { name: 'maps', version: '2.0.0' }))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('plugins.removeNamed', { name: 'Dials' }) }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(t('plugins.confirmRemove', { name: 'Dials' }));
    await user.click(within(dialog).getByRole('button', { name: t('plugins.remove') }));
    await waitFor(() => expect(server.to('DELETE /api/admin/plugins/dials')).toHaveLength(1));
    expect(await screen.findByText(t('plugins.removed', { name: 'Dials' }))).toBeTruthy();
    expect(screen.getByText(t('plugins.restart.removed', { name: 'dials' }))).toBeTruthy();
  });

  it.each([
    [true, 'plugins.gallerySigned'],
    [false, 'plugins.galleryUnsigned'],
    [null, 'plugins.galleryFrom'],
  ] as const)('says whether the gallery’s list is signed (%s)', async (signed, text) => {
    const url = 'https://gallery.example/index.json';
    fakeServer({ 'GET /api/admin/plugins': () => plugins({ gallery: { url, signed, error: signed === null ? 'Not signed with a key' : null, problems: [], plugins: [] } }) });
    render(<PluginsSetting />);
    expect(await screen.findByText(t(text, { url }))).toBeTruthy();
  });

  it('tells a plugin installed since the start from one the server skipped, and why', async () => {
    fakeServer({
      'GET /api/admin/plugins': () =>
        plugins({
          pending: [
            { name: 'dials', version: '1.1.0', skipped: null },
            { name: 'broken', version: '2.0.0', skipped: 'server file index.js must be in a folder of its own' },
          ],
        }),
    });
    render(<PluginsSetting />);
    await screen.findByText(t('plugins.skipped'));
    expect(screen.getByText('broken 2.0.0: server file index.js must be in a folder of its own')).toBeTruthy();
    // Starting again loads the one installed; the skipped one is not said to be waiting for it.
    expect(screen.getByText(t('plugins.restart.installed', { name: 'dials', version: '1.1.0' }))).toBeTruthy();
    expect(screen.queryByText(t('plugins.restart.installed', { name: 'broken', version: '2.0.0' }))).toBeNull();
  });
});
