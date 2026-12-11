import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { EvidenceBody } from '../../web/src/pages/AnalysisAnswer';
import { CrossPicker } from '../../web/src/pages/CrossPicker';
import { fakeServer } from './fake-server';

/** Building an analysis on earlier investigations: choosing them, and where carried evidence came from. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CrossPicker', () => {
  it('offers the person’s investigations and the team’s, and builds on the ones chosen', async () => {
    const onCross = vi.fn(async () => undefined);
    render(
      <CrossPicker
        mine={[
          { id: 'a', title: 'Sales last week' },
          { id: 'now', title: 'The one on screen' },
        ]}
        team={[{ id: 'b', title: 'Returns by store', owner: 'Luis' }]}
        crossed={[]}
        current="now"
        onCross={onCross}
      />,
    );
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('ana.cross') }));
    // The analysis on screen is not offered.
    expect(screen.queryByRole('checkbox', { name: /The one on screen/ })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: /Sales last week/ }));
    await user.click(screen.getByRole('checkbox', { name: /Returns by store/ }));
    await user.click(screen.getByRole('button', { name: t('ana.cross.go', { n: 2 }) }));
    await waitFor(() => expect(onCross).toHaveBeenCalledWith(['a', 'b']));
  });

  it('lets no more be chosen than an analysis may build on, nor one already crossed', async () => {
    render(
      <CrossPicker
        mine={[
          { id: 'a', title: 'A' },
          { id: 'b', title: 'B' },
          { id: 'x', title: 'X' },
        ]}
        team={[]}
        crossed={['1', '2', '3', '4'].map((id) => ({ id, title: id, owner: 'Ana' })).concat({ id: 'x', title: 'X', owner: 'Ana' }).slice(0, 4)}
        current={null}
        onCross={async () => undefined}
      />,
    );
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('ana.cross') }));
    await user.click(screen.getByRole('checkbox', { name: /^A/ }));
    expect((screen.getByRole('checkbox', { name: /^B/ }) as HTMLInputElement).disabled).toBe(true);
  });

  it('is not offered once the analysis builds on as many as it may', () => {
    const crossed = Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, title: `X${i}`, owner: 'Ana' }));
    const { container } = render(<CrossPicker mine={[{ id: 'a', title: 'A' }]} team={[]} crossed={crossed} current={null} onCross={async () => undefined} />);
    expect(container.innerHTML).toBe('');
  });

  it('says how many more there are than it lists', async () => {
    const mine = Array.from({ length: 23 }, (_, i) => ({ id: `m${i}`, title: `Mine ${i}` }));
    render(<CrossPicker mine={mine} team={[]} crossed={[]} current={null} onCross={async () => undefined} />);
    await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: t('ana.cross') }));
    expect(screen.getAllByRole('checkbox')).toHaveLength(20);
    expect(screen.getByText(t('ana.cross.more', { n: 3 }))).toBeTruthy();
  });
});

describe('carried evidence', () => {
  it('says which investigation it came from, and whose', async () => {
    fakeServer({
      'GET /api/chat/c2/evidence/E1': () => ({
        id: 'E1',
        tool: 'run_query',
        input: { sql: 'SELECT 1' },
        columns: [{ name: 'n', type: 'UInt8' }],
        rows: [[1]],
        truncated: false,
        origin: { conversation: 'c1', title: 'Sales last week', owner: 'Ana', evidence: 'E3', at: new Date().toISOString() },
      }),
    });
    render(<EvidenceBody conversation="c2" id="E1" />);
    expect(await screen.findByText(/“Sales last week” by Ana \(E3 there\)/)).toBeTruthy();
  });
});
