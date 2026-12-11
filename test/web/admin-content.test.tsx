import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DatasetExtract, PendingPage, TeamAdmin, TeamDataset } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { AdminPages } from '../../web/src/pages/AdminPages';
import { Datasets } from '../../web/src/pages/AdminDatasets';
import { Extracts } from '../../web/src/pages/AdminExtracts';
import { ConfirmHost } from '../../web/src/ui';
import { fakeServer } from './fake-server';

/** A team lead's work on the team's content: datasets, extracts and pages made outside the platform. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const dataset = (over: Partial<TeamDataset> = {}): TeamDataset => ({
  name: 'sales_by_campaign',
  description: 'Sales per campaign.',
  connection: 'replica',
  reads_apps: false,
  parameters: 0,
  columns: 2,
  used_by: [],
  updated_at: new Date().toISOString(),
  updated_by: 'Ana',
  certified: false,
  certified_at: null,
  certified_by: null,
  cache_seconds: null,
  based_on: [],
  base_of: [],
  ...over,
});

describe('a team’s datasets', () => {
  it('are certified after confirming, renamed, and deleted after asking', async () => {
    const BASE = '/api/admin/teams/demo/spain/datasets/sales_by_campaign';
    const server = fakeServer({
      [`PUT ${BASE}/certified`]: () => ({ ok: true }),
      [`PATCH ${BASE}`]: () => ({ ok: true }),
      [`DELETE ${BASE}`]: () => ({ ok: true }),
    });
    const reload = vi.fn(async () => undefined);
    render(
      <>
        <Datasets team="demo/spain" data={{ datasets: [dataset()] } as unknown as TeamAdmin} reload={reload} />
        <ConfirmHost />
      </>,
    );
    const user = userEvent.setup({ delay: null });

    await user.click(screen.getByRole('button', { name: t('team.datasets.certify') }));
    const certify = await screen.findByRole('alertdialog');
    expect(certify.textContent).toContain(t('team.datasets.confirmCertify', { name: 'sales_by_campaign' }));
    await user.click(within(certify).getByRole('button', { name: t('team.datasets.certify') }));
    await waitFor(() => expect(server.to(`PUT ${BASE}/certified`)).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: t('team.datasets.rename') }));
    const name = screen.getByLabelText(t('team.datasets.renameLabel', { name: 'sales_by_campaign' }));
    await user.clear(name);
    await user.type(name, 'campaign_sales{Enter}');
    await waitFor(() => expect(server.to(`PATCH ${BASE}`)[0]?.body).toEqual({ name: 'campaign_sales' }));

    await user.click(screen.getByRole('button', { name: `${t('team.datasets.delete')} sales_by_campaign` }));
    const remove = await screen.findByRole('alertdialog');
    expect(remove.textContent).toContain(t('team.datasets.confirmDelete', { name: 'sales_by_campaign' }));
    await user.click(within(remove).getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(server.to(`DELETE ${BASE}`)).toHaveLength(1));
    expect(reload).toHaveBeenCalled();
  });
});

describe('a team’s extracts', () => {
  it('are deleted after asking, naming the table', async () => {
    const BASE = '/api/admin/teams/demo/spain/extracts';
    const extract: DatasetExtract = {
      id: 'e1',
      dataset: 'queues_now',
      table: 'queues_history',
      mode: 'append',
      every_minutes: 15,
      keep_days: 30,
      created_by: 'Ana',
      next_run_at: null,
      last_run_at: null,
      last_status: null,
      last_error: null,
      last_rows: null,
      paused: false,
    } as unknown as DatasetExtract;
    let gone = false;
    const server = fakeServer({
      [`GET ${BASE}`]: () => ({ extracts: gone ? [] : [extract] }),
      [`DELETE ${BASE}/e1`]: () => {
        gone = true;
        return { ok: true };
      },
    });
    render(
      <>
        <Extracts team="demo/spain" datasets={['queues_now']} />
        <ConfirmHost />
      </>,
    );
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole('button', { name: new RegExp(`${t('common.delete')}\\s*queues_history`) }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(t('ext.confirmDelete', { table: 'queues_history' }));
    await user.click(within(dialog).getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(server.to(`DELETE ${BASE}/e1`)).toHaveLength(1));
    expect(await screen.findByText(t('ext.none'))).toBeTruthy();
  });
});

describe('pages made outside the platform', () => {
  const page: PendingPage = {
    bundle: 'b1',
    dashboard: 'sales_map',
    title: 'Sales map',
    owner: 'Luis',
    uploaded_at: new Date().toISOString(),
    entry: 'index.html',
    sites: ['https://tiles.example.com'],
    size: 2048,
    files: [
      { path: 'index.html', size: 1024 },
      { path: 'js/map.js', size: 1024 },
    ],
    folder: '/api/pages/b1/',
  };

  it('are allowed by a lead who was told the sites they reach, after seeing their files', async () => {
    let allowed = false;
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/pages': () => ({ pages: allowed ? [] : [page] }),
      'POST /api/admin/teams/demo/spain/pages/b1/allow': () => {
        allowed = true;
        return { allowed: true, sites: page.sites };
      },
    });
    const reload = vi.fn(async () => undefined);
    render(
      <>
        <AdminPages team="demo/spain" reload={reload} />
        <ConfirmHost />
      </>,
    );
    const user = userEvent.setup({ delay: null });
    expect(await screen.findByRole('heading', { name: 'Sales map' })).toBeTruthy();
    // Each file opens from the page's folder, its path kept.
    expect(screen.getByRole('link', { name: /js\/map\.js/ }).getAttribute('href')).toBe('/api/pages/b1/js/map.js');
    await user.click(screen.getByRole('button', { name: t('team.pages.preview') }));
    expect(screen.getByTitle(t('page.frameTitle')).getAttribute('sandbox')).toBe('allow-scripts allow-downloads');
    await user.click(screen.getByRole('button', { name: t('page.allow') }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(t('page.allow.confirmSites', { sites: 'https://tiles.example.com' }));
    await user.click(within(dialog).getByRole('button', { name: t('page.allow') }));
    await waitFor(() => expect(server.to('POST /api/admin/teams/demo/spain/pages/b1/allow')).toHaveLength(1));
    expect(await screen.findByText(t('team.pages.none'))).toBeTruthy();
    expect(reload).toHaveBeenCalled();
  });
});
