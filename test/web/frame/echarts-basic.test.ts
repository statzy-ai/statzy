import { beforeAll, expect, it, vi } from 'vitest';
import '../../../web/frame/runtime';
import '../../../plugins/core/index.js';
import coreManifest from '../../../plugins/core/plugin.json';
import coreSample from '../../../plugins/core/sample-data.json';
import * as basic from '../../../web/frame/echarts-basic';
import { charts, fakeEcharts } from './fake-echarts';
import { listen, show } from './harness';

/*
 * The lighter chart library (web/frame/echarts-basic.ts) draws the core components as the whole one does. What it
 * lacks would not fail: a chart would come out without it. So every chart of the core examples, and of variants
 * that use the parts the examples do not, is drawn to SVG text with each, and the texts must be the same.
 */

const sample = coreSample as unknown as Record<string, { columns: { name: string; type: string }[]; rows: unknown[][] }>;
const data = Object.fromEntries(Object.entries(sample).map(([name, s]) => [name, { ...s, truncated: false }]));
const examples = (coreManifest as unknown as { components: { tag: string; example: string }[] }).components;

/** The core components that draw with the library. */
const CHARTS = ['bar-chart', 'line-chart', 'combo-chart', 'treemap', 'sankey', 'scatter', 'histogram', 'heatmap', 'calendar', 'timeline', 'pace'].map((t) => `pt-${t}`);

/** What the examples leave out: marks, zones and labels a page may ask for. */
const VARIANTS = [
  '<pt-line-chart data="daily" x="day" y="orders" area="on" target="20" events="on"></pt-line-chart>',
  '<pt-bar-chart data="daily" x="day" y="orders,spend" labels="Orders,Spend" stacked="on" target="20" events="on"></pt-bar-chart>',
  '<pt-combo-chart data="daily" x="day" bars="spend" lines="orders" target="20" events="on"></pt-combo-chart>',
  '<pt-scatter data="campaigns" x="spend" y="sales" label="campaign" x-line="avg" y-line="avg"></pt-scatter>',
  '<pt-histogram data="orders" value="amount" marks="mean,p90" limit="100"></pt-histogram>',
];

/** Every chart drawn, as the option its component set. */
const options: { of: string; option: unknown }[] = [];

/** A chart's SVG, without what counts up from one drawing to the next (ids of clips and styles). */
function svg(library: Pick<typeof basic, 'init'>, option: unknown): string {
  const chart = library.init(null, null, { renderer: 'svg', ssr: true, width: 640, height: 320 });
  chart.setOption({ ...(option as object), animation: false });
  const text = chart.renderToSVGString();
  chart.dispose();
  return text.replace(/zr\d+-(c|cls-|g|s|p)?\d+/g, 'zr').replace(/ecmeta_[a-z_]+="[^"]*"/g, '');
}

beforeAll(() => {
  listen();
  window.echarts = fakeEcharts;
  // jsdom has no canvas to measure texts with: the library takes its own estimate, the same with each.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const days = data['daily']!.rows.map((r) => String(r[data['daily']!.columns.findIndex((c) => c.name === 'day')]).slice(0, 10)).sort();
  const events = [
    { day: days[2]!, end_day: null, label: 'Launch', kind: 'launch' },
    { day: days[5]!, end_day: days[8]!, label: 'Outage', kind: 'incident' },
  ];
  for (const [of, html] of [...examples.map((c) => [c.tag, c.example] as const), ...VARIANTS.map((v) => [v, v] as const)]) {
    charts.length = 0;
    show(html, data, { events });
    for (const chart of charts) options.push({ of, option: chart.option });
  }
});

it('has what every core example is drawn with: the same drawing as with the whole library', async () => {
  // Development builds of the library say what a chart asks for and is not there.
  const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  expect([...new Set(options.map((o) => o.of))].sort()).toEqual([...examples.filter((c) => CHARTS.includes(c.tag)).map((c) => c.tag), ...VARIANTS].sort());
  // The variants do ask for what they are here for.
  const drawn = JSON.stringify(options.map((o) => o.option));
  for (const part of ['markLine', 'markArea', 'visualMap', 'calendar', 'legend', 'containLabel']) expect(drawn, part).toContain(part);
  const light = options.map((o) => svg(basic, o.option));
  expect(said.mock.calls.flat()).toEqual([]);
  expect(warned.mock.calls.flat().filter((m) => /import|not exist|not found/i.test(String(m)))).toEqual([]);
  // Only now, since the whole library registers its parts with the same core the lighter one is made of.
  const whole = await import('echarts');
  options.forEach((o, i) => expect(light[i], o.of).toBe(svg(whole, o.option)));
});
