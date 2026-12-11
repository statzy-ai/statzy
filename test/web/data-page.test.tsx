import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TeamData } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { DataPage } from '../../web/src/pages/DataPage';
import { fakeServer } from './fake-server';

/** Data › Datasets: the team's datasets with the tables each one reads, found by a name or by a table. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const dataset = (name: string, tables: string[], description = ''): TeamData['datasets'][number] => ({
  name,
  certified: false,
  description,
  connection: 'replica',
  parameters: [],
  tables,
});

const team: TeamData = {
  connections: [{ name: 'replica', kind: 'clickhouse', databases: ['sales'] }],
  datasets: [
    dataset('sales_by_campaign', ['orders'], 'Sales per campaign.'),
    dataset('customers_orders', ['customers', 'orders']),
    dataset('stock_left', ['stock'], 'What is left in the warehouse.'),
  ],
  can_manage: false,
  can_edit: true,
  team: 'demo/spain',
};

describe('the datasets of the team', () => {
  it('shows the tables each one reads and finds the ones that read a table', async () => {
    fakeServer({ 'GET /api/data': () => team });
    render(<DataPage />);
    const table = await screen.findByRole('table', { name: t('data.tab.datasets') });
    expect(within(table).getByRole('columnheader', { name: t('data.col.tables') })).toBeTruthy();
    expect(within(table).getByText('customers, orders')).toBeTruthy();

    const find = screen.getByRole('searchbox', { name: t('data.datasets.find') });
    // A table written as the database names it, with its schema and quotes, is found by its own name.
    await userEvent.type(find, 'Sales."ORDERS"');
    expect(screen.getByRole('status').textContent).toBe(t('data.datasets.found.other', { n: 2 }));
    expect(within(table).queryByText('stock_left')).toBeNull();
    expect(within(table).getByText('sales_by_campaign')).toBeTruthy();
    expect(within(table).getByText('customers_orders')).toBeTruthy();

    await userEvent.clear(find);
    await userEvent.type(find, 'warehouse');
    expect(within(table).getByText('stock_left')).toBeTruthy();
    expect(within(table).queryByText('customers_orders')).toBeNull();

    await userEvent.clear(find);
    await userEvent.type(find, 'invoices');
    expect(screen.getByRole('status').textContent).toBe(t('data.datasets.foundNone'));
  });
});
