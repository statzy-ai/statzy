import { beforeAll, expect, it } from 'vitest';
import '../../../web/frame/runtime';
import '../../../plugins/core/index.js';
import { fakeEcharts, lastChart } from './fake-echarts';
import { draw, listen, page, send, sent, source, text } from './harness';

/*
 * The chart library (about a megabyte) is listed apart by the frame's page: the frame asks the parent for it
 * only when a page it draws has a component that draws charts, and only the lighter build of it while every
 * component of the page says that is enough. In a file of its own: each is asked for once.
 */

const sales = source({ campaign: 'String', leads: 'Int32' }, [
  ['A', 3],
  ['B', 5],
]);

beforeAll(() => {
  window.echarts = undefined;
  const boot = document.createElement('script');
  boot.type = 'application/json';
  boot.id = 'pt-boot';
  boot.textContent = JSON.stringify({ scripts: [], charts: { src: '/static/vendor/echarts.min.js', v: 'abc' }, basicCharts: { src: '/static/vendor/echarts.basic.min.js', v: 'def' } });
  document.head.appendChild(boot);
});

it('draws a page without charts at once, and asks for the chart library only for a page that has them', async () => {
  listen();
  draw('<section data-block="a"><pt-kpi data="sales" value="leads" aggregate="sum" label="Leads"></pt-kpi></section>', { data: { sales } });
  expect(sent('rendered')).toHaveLength(1);
  expect(sent('scripts-needed')).toHaveLength(0);
  expect(text(page())).toContain('8');

  draw('<section data-block="a"><h2>First</h2><pt-bar-chart data="sales" x="campaign" y="leads"></pt-bar-chart></section>', { data: { sales } });
  // Nothing is drawn until the library is there; the page sent last is the one that waits.
  draw('<section data-block="a"><h2>Second</h2><pt-bar-chart data="sales" x="campaign" y="leads"></pt-bar-chart></section>', { data: { sales } });
  expect(sent('rendered')).toHaveLength(1);
  expect(sent('scripts-needed')).toEqual([{ type: 'scripts-needed', scripts: [{ src: '/static/vendor/echarts.basic.min.js', v: 'def' }] }]);

  // The parent posts its text, which the frame runs (here, the library stands ready already).
  window.echarts = fakeEcharts;
  send({ type: 'scripts', texts: [''] });
  await expect.poll(() => sent('rendered')).toHaveLength(2);
  expect(text(page()?.querySelector('h2'))).toBe('Second');
  expect(page()?.querySelector('.pt-error')).toBeNull();
  expect(sent('scripts-needed')).toHaveLength(1);
});

it('loads the whole library once a page has a component that may need it, and keeps the charts drawn before', async () => {
  listen();
  const drew: unknown[] = [];
  const disposed: string[] = [];
  // A plugin of another author: it says it draws charts, or says nothing.
  window.platform!.defineComponent('pt-any-chart', { render: (ctx) => (drew.push(ctx.libs.echarts), undefined) });
  const chart = lastChart();
  chart.dispose = () => disposed.push('first');
  const bar = '<section data-block="a"><h2>Second</h2><pt-bar-chart data="sales" x="campaign" y="leads"></pt-bar-chart></section>';

  draw(`${bar}<section data-block="b"><pt-any-chart></pt-any-chart></section>`, { data: { sales } });
  expect(sent('scripts-needed')).toEqual([{ type: 'scripts-needed', scripts: [{ src: '/static/vendor/echarts.min.js', v: 'abc' }] }]);
  expect(drew).toEqual([]);
  const whole = { ...fakeEcharts };
  window.echarts = whole;
  send({ type: 'scripts', texts: [''] });
  await expect.poll(() => sent('rendered')).toHaveLength(1);
  expect(drew).toEqual([whole]);

  // Neither is asked for again, whatever comes next; a chart of the lighter one is let go by what drew it.
  draw('<section data-block="b"><pt-any-chart></pt-any-chart></section>', { data: { sales } });
  draw(bar, { data: { sales } });
  expect(sent('scripts-needed')).toHaveLength(1);
  expect(disposed).toEqual(['first']);
});
