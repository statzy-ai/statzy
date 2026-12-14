import { describe, expect, it } from 'vitest';
import type { DashboardDoc } from '../src/dashboards/validate.js';
import { fixedFilters, withFixed } from '../src/shares.js';

/**
 * A signed view's token fixes some of a dashboard's filters: the view takes
 * them over whatever the viewer sends, and does not give out the sources that
 * list a fixed filter's choices. The rules on their own, without HTTP.
 */

const doc = {
  filters: [
    { name: 'region', type: 'list', label: 'Region', options: { data: 'regions', value: 'region' } },
    { name: 'period', type: 'date_range', label: 'Period' },
    { name: 'amount', type: 'number_range', label: 'Amount' },
    { name: 'q', type: 'search', label: 'Search' },
  ],
} as unknown as Pick<DashboardDoc, 'filters'>;

describe('the filters a signed view fixes', () => {
  it('names each fixed filter once and hides the source of a fixed list’s choices', () => {
    expect(fixedFilters(doc, undefined)).toBeNull();
    const fixed = fixedFilters(doc, { region: ['north'], 'period.from': '2026-01-01', 'period.to': '2026-01-31', 'amount.to': '10' });
    expect(fixed?.names).toEqual(['region', 'period', 'amount']);
    expect([...fixed!.hidden]).toEqual(['regions']);
    // A search fixed hides nothing: it lists no choices.
    expect([...fixedFilters(doc, { q: 'acme' })!.hidden]).toEqual([]);
  });

  it('refuses what is not a filter of the dashboard, or an end of one that has none', () => {
    const refused = (fixed: Record<string, string>) => {
      try {
        fixedFilters(doc, fixed);
        return null;
      } catch (err) {
        return (err as { code?: string }).code;
      }
    };
    expect(refused({ country: 'es' })).toBe('share.token_filter');
    expect(refused({ 'region.from': 'a' })).toBe('share.token_filter');
    expect(refused({ 'period.middle': '2026-01-15' })).toBe('share.token_filter');
    expect(refused({ 'period.from.day': '1' })).toBe('share.token_filter');
    expect(refused({ 'amount.from': '1' })).toBeNull();
  });

  it('puts the fixed values over the viewer’s, ends and all, and leaves the others', () => {
    const viewer = { region: ['south', 'north'], period: 'last_7_days', 'period.from': '2025-01-01', q: 'mine' };
    expect(withFixed(viewer, undefined)).toBe(viewer);
    expect(withFixed(viewer, { region: ['north'], 'period.to': '2026-01-31' })).toEqual({ q: 'mine', region: ['north'], 'period.to': '2026-01-31' });
  });
});
