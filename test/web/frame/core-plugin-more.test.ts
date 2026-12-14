import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../web/frame/runtime';
import '../../../plugins/core/index.js';
import { charts, fakeEcharts, lastChart } from './fake-echarts';
import { listen, send, sent, show, source, text } from './harness';

/*
 * The core plugin's newer components (pt-combo-chart, pt-sparkline,
 * pt-progress, pt-pivot), drawn by the frame's runtime as a dashboard would be.
 */

// The frame's style sheet sets the theme's colours; jsdom does not load it. A page's own accent replaces it inline.
const sheet = document.createElement('style');
sheet.textContent = ':root { --accent: #047857; }';
document.head.appendChild(sheet);

beforeEach(() => {
  listen();
  charts.length = 0;
  window.echarts = fakeEcharts;
});

afterEach(() => {
  send({ type: 'select-mode', on: false });
  vi.restoreAllMocks();
});

const FAILED = 'This component failed to draw: ';
const rowsOf = (el: Element, selector: string) => Array.from(el.querySelectorAll(selector)).map((tr) => Array.from(tr.children).map(text));

describe('pt-combo-chart', () => {
  const daily = source({ day: 'Date', spend: 'Float64', orders: 'Int32', cpa: 'Float64' }, [
    ['2026-11-01', 100, 4, 25],
    ['2026-11-02', 150, 5, 30],
    ['2026-11-03', 90, 6, 15],
  ]);

  it('draws bars and lines over the same dates, the lines on their own axis when measured another way', () => {
    show('<pt-combo-chart data="daily" x="day" bars="spend" lines="cpa" bar-labels="Spend" line-labels="Cost per order" format="money0:EUR" line-format="money:EUR" title="Spend and CPA"></pt-combo-chart>', { daily });
    const o = lastChart().option;
    expect(o.series.map((s: { type: string; name: string; yAxisIndex: number }) => [s.type, s.name, s.yAxisIndex])).toEqual([
      ['bar', 'Spend', 0],
      ['line', 'Cost per order', 1],
    ]);
    expect(o.series[0].data).toEqual([100, 150, 90]);
    expect(o.series[1].data).toEqual([25, 30, 15]);
    expect(o.yAxis).toHaveLength(2);
    expect(o.yAxis[1].position).toBe('right');
    // The right axis draws no grid of its own.
    expect(o.yAxis[1].splitLine.show).toBe(false);
    // Each series formats its own values; the one bar takes the accent, the line another colour.
    expect(o.series[0].tooltip.valueFormatter(1234.5)).toBe('€1,235');
    expect(o.series[1].tooltip.valueFormatter(25)).toBe('€25.00');
    expect(o.series[0].color).not.toBe(o.series[1].color);
    expect(o.legend).toBeTruthy();
    expect(lastChart().getDom().getAttribute('aria-label')).toMatch(/^Bar and line chart: Spend and CPA\. 3 categories/);
  });

  it('keeps one axis when bars and lines share their measure', () => {
    show('<pt-combo-chart data="daily" x="day" bars="spend" lines="cpa" format="num"></pt-combo-chart>', { daily });
    const o = lastChart().option;
    expect(Array.isArray(o.yAxis)).toBe(false);
    expect(o.series.map((s: { yAxisIndex: number }) => s.yAxisIndex)).toEqual([0, 0]);
  });

  it('says when it draws only the first categories, and when there is nothing to draw', () => {
    const many = source({ k: 'String', v: 'Int32', r: 'Float64' }, Array.from({ length: 60 }, (_, i) => [`c${i}`, i, i / 2]));
    const el = show('<pt-combo-chart data="many" x="k" bars="v" lines="r"></pt-combo-chart>', { many });
    expect(lastChart().option.xAxis.data).toHaveLength(50);
    expect(text(el.querySelector('.pt-chart-note'))).toMatch(/50.*60/);
    const none = show('<pt-combo-chart data="empty" x="k" bars="v" lines="r"></pt-combo-chart>', { empty: source({ k: 'String', v: 'Int32', r: 'Float64' }, []) });
    expect(none.querySelector('.pt-empty')).not.toBeNull();
  });
  // What a bar chart has: sort, stacked bars, a target line and a click that filters the page.
  const byChannel = source({ channel: 'String', paid: 'Int32', organic: 'Int32', rate: 'Float64' }, [
    ['Mail', 10, 5, 0.2],
    ['Search', 30, 10, 0.4],
    ['Social', 20, 2, 0.1],
  ]);

  it('sorts by the first bars and stacks the bars, the lines staying as they are', () => {
    show('<pt-combo-chart data="by" x="channel" bars="paid, organic" lines="rate" line-format="pct" sort="desc" stacked="true"></pt-combo-chart>', { by: byChannel });
    const o = lastChart().option;
    expect(o.xAxis.data).toEqual(['Search', 'Social', 'Mail']);
    expect(o.series.map((s: { stack?: string }) => s.stack)).toEqual(['bars', 'bars', undefined]);
    expect(o.series[0].data).toEqual([30, 20, 10]);
    // Only the top bar is rounded.
    expect(o.series[0].itemStyle.borderRadius).toBe(0);
    expect(o.series[1].itemStyle.borderRadius).toEqual([2, 2, 0, 0]);
    show('<pt-combo-chart data="by" x="channel" bars="paid" lines="rate" stacked="true" sort="asc"></pt-combo-chart>', { by: byChannel });
    expect(lastChart().option.xAxis.data).toEqual(['Mail', 'Social', 'Search']);
    // One bars column has nothing to stack on.
    expect(lastChart().option.series[0].stack).toBeUndefined();
  });

  it('draws a target on the bars’ axis, reached by the axis and said in words', () => {
    show('<pt-combo-chart data="by" x="channel" bars="paid, organic" lines="rate" line-format="pct" stacked="true" target="60" target-label="Goal" title="Leads"></pt-combo-chart>', { by: byChannel });
    const chart = lastChart();
    const option = chart.option;
    expect(option.series[0].markLine.data[0].yAxis).toBe(60);
    // The stacked bars reach 40 at most: the left axis goes up to the line.
    expect(option.yAxis[0].max).toBeGreaterThanOrEqual(60);
    expect(chart.getDom().getAttribute('aria-label')).toMatch(/Goal/);
    show('<pt-combo-chart data="by" x="channel" bars="paid" lines="rate"></pt-combo-chart>', { by: byChannel });
    expect(lastChart().option.series[0].markLine).toBeUndefined();
  });

  it('sets the filters of the page from the category clicked, by its bars, its points or the keyboard', () => {
    const el = show('<pt-combo-chart data="by" x="channel" bars="paid" lines="rate" sort="desc" click-filters="source:channel" click-tab="source"></pt-combo-chart>', { by: byChannel });
    const before = sent('filter').length;
    lastChart().fire('click', { dataIndex: 0, seriesIndex: 1 });
    expect(sent('filter').slice(before)).toEqual([{ type: 'filter', values: { source: 'Search' }, tab: 'source' }]);
    const host = el.querySelector<HTMLElement>('.pt-chart')!;
    for (let i = 0; i < 3; i++) host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(sent('filter').slice(before)[1]).toEqual({ type: 'filter', values: { source: 'Mail' }, tab: 'source' });
  });
});

describe('pt-sparkline', () => {
  // Out of order on purpose: dates are put in order.
  const daily = source({ day: 'Date', orders: 'Int32' }, [
    ['2026-11-03', 12],
    ['2026-11-01', 10],
    ['2026-11-02', 8],
  ]);

  it('shows the last value, the change since the first point and a line of every value in order', () => {
    const el = show('<pt-sparkline label="Orders" data="daily" x="day" y="orders" format="int" better="up"></pt-sparkline>', { daily });
    expect(text(el.querySelector('.kpi-label'))).toBe('Orders');
    expect(text(el.querySelector('.kpi-value'))).toBe('12');
    const change = el.querySelector('.pt-delta')!;
    expect(change.className).toBe('pt-delta good');
    expect(change.getAttribute('aria-label')).toMatch(/^Up 20\.0% since Nov 1 \(.+\), better$/);
    const svg = el.querySelector('svg.pt-spark-line')!;
    expect(svg.getAttribute('aria-label')).toBe('Orders: 3 points, from 10 to 12');
    const path = svg.querySelector('path')!.getAttribute('d')!;
    // Three points, left to right: 10 (middle), 8 (lowest, at the bottom), 12 (highest, at the top).
    const ys = path.split(/[ML]/).filter(Boolean).map((p) => Number(p.trim().split(' ')[1]));
    expect(ys).toHaveLength(3);
    expect(ys[1]).toBeGreaterThan(ys[0]!);
    expect(ys[2]).toBeLessThan(ys[0]!);
    expect(svg.querySelector('circle')).not.toBeNull();
  });

  it('adds the values up when asked, and says so when the data was cut off', () => {
    const cut = source({ day: 'Date', orders: 'Int32' }, [['2026-11-01', 10], ['2026-11-02', 8]], true);
    const el = show('<pt-sparkline label="Orders" data="cut" x="day" y="orders" aggregate="sum" format="int"></pt-sparkline>', { cut });
    expect(text(el.querySelector('.kpi-value'))).toBe('18');
    expect(el.querySelector('.pt-truncated')).not.toBeNull();
  });

  it('says why its figure is a dash when there are no rows', () => {
    const el = show('<pt-sparkline label="Orders" data="none" x="day" y="orders"></pt-sparkline>', { none: source({ day: 'Date', orders: 'Int32' }, []) });
    expect(text(el.querySelector('.kpi-value'))).toBe('–');
    expect(text(el.querySelector('.kpi-note'))).toBe('No data for this selection.');
  });

  it('draws no line for a single point or for amounts in several currencies', () => {
    const one = show('<pt-sparkline label="Orders" data="one" x="day" y="orders"></pt-sparkline>', { one: source({ day: 'Date', orders: 'Int32' }, [['2026-11-01', 4]]) });
    expect(one.querySelector('svg')).toBeNull();
    expect(text(one.querySelector('.kpi-value'))).toBe('4');
    const mixed = source({ day: 'Date', spend: 'Float64', currency: 'String' }, [['2026-11-01', 10, 'EUR'], ['2026-11-02', 20, 'USD']]);
    const m = show('<pt-sparkline label="Spend" data="mixed" x="day" y="spend" aggregate="sum" format="money:currency"></pt-sparkline>', { mixed });
    expect(m.querySelector('svg')).toBeNull();
    expect(text(m.querySelector('.kpi-value'))).toBe('Mixed currencies');
  });
});

describe('pt-progress', () => {
  it('shows a value against its goal: the share, what is left, and a progress bar for screen readers', () => {
    const month = source({ sales: 'Int32', goal: 'Int32' }, [[620, 1000]]);
    const el = show('<pt-progress label="Monthly sales" data="month" value="sales" goal="goal" format="int"></pt-progress>', { month });
    expect(text(el.querySelector('.pt-progress-label'))).toBe('Monthly sales');
    expect(text(el.querySelector('.pt-progress-figure'))).toBe('620 of 1,000');
    const bar = el.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('62');
    expect(bar.getAttribute('aria-valuetext')).toBe('62.0% of the goal');
    expect(el.querySelector<HTMLElement>('.pt-progress-fill')!.style.width).toBe('62%');
    expect(text(el.querySelector('.pt-progress-foot'))).toBe('62.0% 380 to go');
  });

  it('marks a goal reached with a sign, and a limit passed (better="down") as a warning', () => {
    const done = show('<pt-progress label="Leads" data="d" value="v" target="100"></pt-progress>', { d: source({ v: 'Int32' }, [[60], [70]]) });
    // Rows add up by default; the bar stops at full.
    expect(text(done.querySelector('.pt-progress-figure'))).toBe('130 of 100');
    expect(done.querySelector<HTMLElement>('.pt-progress-fill')!.style.width).toBe('100%');
    expect(text(done.querySelector('.pt-progress-foot .good'))).toBe('✓ Goal reached · 30 over');
    const budget = show('<pt-progress label="Spend" data="d" value="v" target="100" better="down"></pt-progress>', { d: source({ v: 'Int32' }, [[120]]) });
    expect(budget.querySelector('.pt-progress-fill')!.classList.contains('bad')).toBe(true);
    expect(text(budget.querySelector('.pt-progress-foot .bad'))).toBe('⚠︎ Over the limit by 20');
    const under = show('<pt-progress label="Spend" data="d" value="v" target="100" better="down"></pt-progress>', { d: source({ v: 'Int32' }, [[40]]) });
    expect(text(under.querySelector('.pt-progress-foot'))).toBe('40.0% 60 left');
  });

  it('draws one bar per group against its own goal', () => {
    const byCampaign = source({ campaign: 'String', spend: 'Float64', budget: 'Float64' }, [
      ['Search', 300, 500],
      ['Search', 100, 500],
      ['Social', 250, 200],
    ]);
    const el = show('<pt-progress data="c" by="campaign" value="spend" goal="budget" better="down" format="int"></pt-progress>', { c: byCampaign });
    expect(Array.from(el.querySelectorAll('.pt-progress-label')).map(text)).toEqual(['Search', 'Social']);
    // The goal repeated on every row of a group counts once.
    expect(Array.from(el.querySelectorAll('.pt-progress-figure')).map(text)).toEqual(['400 of 500', '250 of 200']);
  });

  it('asks for a goal, and says when a group has none', () => {
    const el = show('<pt-progress label="Sales" data="d" value="v"></pt-progress>', { d: source({ v: 'Int32' }, [[1]]) });
    expect(text(el.querySelector('.pt-error')).slice(FAILED.length)).toBe('Set goal (a column of the data) or target (a number).');
    const zero = show('<pt-progress label="Sales" data="d" value="v" goal="g"></pt-progress>', { d: source({ v: 'Int32', g: 'Int32' }, [[5, 0]]) });
    expect(text(zero.querySelector('.pt-progress-foot'))).toBe('No goal');
    expect(zero.querySelector('[role="progressbar"]')).toBeNull();
  });
});

describe('pt-pivot', () => {
  const sales = source({ region: 'String', month: 'Date', revenue: 'Float64' }, [
    ['North', '2026-10-01', 100],
    ['South', '2026-10-01', 40],
    ['North', '2026-09-01', 60],
    ['North', '2026-10-01', 20],
    ['South', '2026-11-01', 80],
  ]);

  it('puts one column per month in order, a row per region, and totals that count every row', () => {
    const el = show('<pt-pivot data="sales" rows="region" columns="month" value="revenue" format="int" headers="Region"></pt-pivot>', { sales });
    expect(rowsOf(el, 'thead tr')).toEqual([['Region', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Total']]);
    expect(rowsOf(el, 'tbody tr')).toEqual([
      ['North', '60', '120', '', '180'],
      ['South', '', '40', '80', '120'],
    ]);
    expect(rowsOf(el, 'tfoot tr')).toEqual([['Total', '60', '160', '80', '300']]);
    expect(el.querySelector('tbody th')!.getAttribute('scope')).toBe('row');
  });

  it('averages instead of adding up, leaves the totals out, and shades cells with heat', () => {
    const el = show('<pt-pivot data="sales" rows="region" columns="month" value="revenue" aggregate="avg" format="int" totals="false" heat></pt-pivot>', { sales });
    expect(rowsOf(el, 'tbody tr')).toEqual([
      ['North', '60', '60', ''],
      ['South', '', '40', '80'],
    ]);
    expect(el.querySelector('tfoot')).toBeNull();
    const shaded = Array.from(el.querySelectorAll<HTMLElement>('tbody td')).filter((td) => td.style.backgroundColor);
    expect(shaded).toHaveLength(4);
    // The largest cell is the darkest: 80 against 40 and 60.
    const alpha = (td: HTMLElement) => Number(/,\s*([\d.]+)\)$/.exec(td.style.backgroundColor)![1]);
    const byValue = new Map(shaded.map((td) => [td.textContent, alpha(td)]));
    expect(byValue.get('80')).toBeGreaterThan(byValue.get('60')!);
    expect(byValue.get('60')).toBeGreaterThan(byValue.get('40')!);
  });

  it('sorts rows by their total or by their name', () => {
    const teams = source({ team: 'String', month: 'String', sales: 'Int32' }, [
      ['Beta', 'm', 10],
      ['Alpha', 'm', 5],
      ['Gamma', 'm', 50],
    ]);
    const order = (sort: string) =>
      rowsOf(show(`<pt-pivot data="teams" rows="team" columns="month" value="sales" sort="${sort}"></pt-pivot>`, { teams }), 'tbody tr').map((r) => r[0]);
    expect(order('total')).toEqual(['Gamma', 'Beta', 'Alpha']);
    expect(order('label')).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(order('none')).toEqual(['Beta', 'Alpha', 'Gamma']);
  });

  it('shows the first columns and says how many there are', () => {
    const wide = source({ k: 'String', c: 'String', v: 'Int32' }, Array.from({ length: 5 }, (_, i) => ['a', `col${i}`, i + 1]));
    const el = show('<pt-pivot data="wide" rows="k" columns="c" value="v" max-columns="3"></pt-pivot>', { wide });
    expect(rowsOf(el, 'thead tr')[0]).toEqual(['k', 'col0', 'col1', 'col2', 'Total']);
    // The total still counts the columns left out.
    expect(rowsOf(el, 'tbody tr')[0]!.at(-1)).toBe('15');
    expect(text(el.querySelector('.pt-chart-note'))).toBe('Showing 3 of 5 columns; the totals count them all.');
  });
});

describe('max-height on tables, pivots and cohorts', () => {
  const sales = source({ region: 'String', month: 'Date', revenue: 'Float64' }, [
    ['North', '2026-10-01', 100],
    ['South', '2026-11-01', 80],
  ]);
  const cohorts = source({ cohort: 'Date', month: 'UInt8', customers: 'Int32' }, [
    ['2026-09-01', 0, 100],
    ['2026-09-01', 1, 60],
  ]);
  const tags = {
    table: (more: string) => `<pt-table data="sales" ${more}></pt-table>`,
    pivot: (more: string) => `<pt-pivot data="sales" rows="region" columns="month" value="revenue" ${more}></pt-pivot>`,
    cohort: (more: string) => `<pt-cohort data="cohorts" cohort="cohort" period="month" value="customers" ${more}></pt-cohort>`,
  };
  /** The height its scroll box stops at, or null when it grows with its rows. */
  const capped = (html: string) => {
    const frame = show(html, { sales, cohorts }).querySelector<HTMLElement>('.pt-scroll-frame')!;
    return frame.classList.contains('pt-scroll-capped') ? frame.style.getPropertyValue('--pt-max-h') : null;
  };

  it.each(Object.entries(tags))('%s scrolls inside the height it is given, kept between 160 and 1,200 pixels', (_, html) => {
    expect(capped(html(''))).toBeNull();
    expect(capped(html('max-height="400"'))).toBe('400px');
    expect(capped(html('max-height="40"'))).toBe('160px');
    expect(capped(html('max-height="5000"'))).toBe('1200px');
    expect(capped(html('max-height="0"'))).toBeNull();
  });
});
