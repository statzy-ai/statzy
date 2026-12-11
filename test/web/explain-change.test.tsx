import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Dashboard, FrameSelection } from '../../web/src/api';
import { t } from '../../web/src/i18n';
import { SelectionCard } from '../../web/src/pages/SelectionCard';
import { fakeServer } from './fake-server';
import { afterEach } from 'vitest';

/** "Explain this change" on a key figure that shows one: a question for the assistant, written for the person to send. */

const board = {
  name: 'sales',
  locale: 'en-US',
  doc: { data: { totals: { dataset: 'totals' } }, filters: [{ name: 'channel', label: 'Channel', type: 'list', options: { data: 'channels', column: 'channel' } }] },
  version: { kind: 'draft', number: 1 },
} as unknown as Dashboard;

const select = (over: Partial<FrameSelection>): FrameSelection => ({ node: 1, block: 'Summary', tag: 'pt-kpi', text: 'Revenue $77,472 ▲ 5.0% vs previous period', rows: [], sources: ['totals'], attributes: {}, path: [], ...over });

const card = (selection: FrameSelection, onExplain = vi.fn()) => {
  render(
    <SelectionCard selection={selection} dashboard={board} data={null} canAsk onAsk={() => undefined} onExplain={onExplain} onClear={() => undefined} onPath={() => undefined} onSelectAnother={() => undefined} />,
  );
  return onExplain;
};

describe('explaining a change', () => {
  it('asks why a figure that compares moved, by the page’s list filters', async () => {
    const asked = card(select({ attributes: { label: 'Revenue', compare: 'revenue_prev' } }));
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('sel.explain') }));
    expect(asked).toHaveBeenCalledWith(t('sel.explainQuestion', { figure: 'Revenue', shown: 'Revenue $77,472 ▲ 5.0% vs previous period', by: 'Channel' }));
  });

  it('is not offered on a figure without a change', () => {
    card(select({ attributes: { label: 'Margin' } }));
    expect(screen.queryByRole('button', { name: t('sel.explain') })).toBeNull();
    expect(screen.getByRole('button', { name: t('sel.ask') })).toBeTruthy();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('noting a day of a chart', () => {
  const point = select({ tag: 'pt-line-chart', attributes: { x: 'day', y: 'orders' }, text: '', point: { label: 'Orders', column: 'orders', row: { day: '2026-11-03', orders: 5 } } });

  it('writes on the team’s calendar what happened on that day, and draws the charts again', async () => {
    const server = fakeServer({
      'POST /api/events': (req) => ({ event: { id: 'e1', day: '2026-11-03', end_day: null, label: (req.body as { label: string }).label, kind: 'incident', created_by: 'Ana' } }),
    });
    const noted = vi.fn();
    render(
      <SelectionCard selection={point} dashboard={board} data={null} canAsk={false} onAsk={() => undefined} onNoteDay={noted} onClear={() => undefined} onPath={() => undefined} onSelectAnother={() => undefined} />,
    );
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: /2026|Nov|11/ }));
    await user.type(screen.getByLabelText(t('cal.label')), 'Server outage');
    await user.selectOptions(screen.getByLabelText(t('cal.kind')), 'incident');
    await user.click(screen.getByRole('button', { name: t('cal.addGo') }));
    await screen.findByRole('status');
    expect(server.to('POST /api/events')[0]?.body).toEqual({ day: '2026-11-03', end_day: null, label: 'Server outage', kind: 'incident', area: null });
    expect(noted).toHaveBeenCalled();
  });

  it('on a dashboard of an area, notes it for that area when the person notes its events, or for the whole team', async () => {
    const inArea = { ...board, area: { id: 'sales', name: 'Sales' } } as Dashboard;
    const server = fakeServer({
      'GET /api/events': () => ({ events: [], can_edit: true, areas: [{ id: 'sales', name: 'Sales' }] }),
      'POST /api/events': (req) => ({ event: { id: 'e1', day: '2026-11-03', end_day: null, label: (req.body as { label: string }).label, kind: 'note', created_by: 'Eva', area: null } }),
    });
    const { unmount } = render(
      <SelectionCard selection={point} dashboard={inArea} data={null} canAsk={false} onAsk={() => undefined} onNoteDay={() => undefined} onClear={() => undefined} onPath={() => undefined} onSelectAnother={() => undefined} />,
    );
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: /2026|Nov|11/ }));
    const area = (await screen.findByLabelText(t('cal.area'))) as HTMLSelectElement;
    await screen.findByDisplayValue('Sales');
    expect([...area.options].map((o) => o.text)).toEqual([t('cal.area.team'), 'Sales']);
    await user.type(screen.getByLabelText(t('cal.label')), 'Spring sale');
    await user.click(screen.getByRole('button', { name: t('cal.addGo') }));
    await screen.findByRole('status');
    expect(server.to('POST /api/events')[0]?.body).toMatchObject({ label: 'Spring sale', area: 'sales' });
    unmount();

    // Someone outside the area notes it for the whole team, without being asked.
    fakeServer({ 'GET /api/events': () => ({ events: [], can_edit: true, areas: [] }) });
    render(
      <SelectionCard selection={point} dashboard={inArea} data={null} canAsk={false} onAsk={() => undefined} onNoteDay={() => undefined} onClear={() => undefined} onPath={() => undefined} onSelectAnother={() => undefined} />,
    );
    await user.click(screen.getByRole('button', { name: /2026|Nov|11/ }));
    await screen.findByLabelText(t('cal.label'));
    expect(screen.queryByLabelText(t('cal.area'))).toBeNull();
  });

  it('is not offered on a point whose x is not a day, nor to those who do not write the calendar', () => {
    const { unmount } = render(
      <SelectionCard selection={point} dashboard={board} data={null} canAsk={false} onAsk={() => undefined} onClear={() => undefined} onPath={() => undefined} onSelectAnother={() => undefined} />,
    );
    expect(screen.queryByRole('button', { name: /2026|Nov|11/ })).toBeNull();
    unmount();
    const campaign = select({ tag: 'pt-bar-chart', attributes: { x: 'campaign' }, text: '', point: { row: { campaign: 'Spring', orders: 5 } } });
    render(
      <SelectionCard selection={campaign} dashboard={board} data={null} canAsk={false} onAsk={() => undefined} onNoteDay={() => undefined} onClear={() => undefined} onPath={() => undefined} onSelectAnother={() => undefined} />,
    );
    expect(screen.queryByRole('button', { name: /calendar|calendario/i })).toBeNull();
  });
});
