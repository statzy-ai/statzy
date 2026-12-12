import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../web/frame/runtime';
import '../../../plugins/maps/index.js';
import { charts, fakeEcharts, lastChart, maps } from './fake-echarts';
import { draw, listen, page, posted, send, sent, source, text, type Message } from './harness';

/*
 * The maps plugin: an amount per place, found by code or by name, on a map the frame asks its parent for when it
 * draws: the world's (the plugin's own file) or a map of regions (another plugin's).
 */

/** The data files the frame's page names, and what the parent answers for each. */
const FILES: Record<string, string> = {
  '/plugin-files/maps/world': readFileSync('plugins/maps/geo/world.json', 'utf8'),
  '/plugin-files/map-spain/es-provinces': readFileSync('gallery/src/map-spain/geo/es-provinces.json', 'utf8'),
  '/plugin-files/map-spain/es-communities': readFileSync('gallery/src/map-spain/geo/es-communities.json', 'utf8'),
};

beforeAll(() => {
  const boot = document.createElement('script');
  boot.id = 'pt-boot';
  boot.type = 'application/json';
  boot.textContent = JSON.stringify({
    files: [
      ...Object.keys(FILES).map((src) => ({ name: src.split('/').at(-1), src, v: 'v1' })),
      { name: 'gone', src: '/plugin-files/maps/gone', v: 'v1' },
    ],
  });
  document.head.appendChild(boot);
});

beforeEach(() => {
  listen();
  // The parent: each file the frame asks for, from its cache, a moment later.
  vi.mocked(window.postMessage).mockImplementation((message: unknown) => {
    const m = message as Message;
    posted.push(m);
    if (m['type'] !== 'file-needed') return;
    const found = FILES[String(m['src'])];
    setTimeout(() => send({ type: 'file', id: m['id'], ...(found === undefined ? { error: 'not found' } : { text: found }) }), 0);
  });
  charts.length = 0;
  window.echarts = fakeEcharts;
});

afterEach(() => {
  send({ type: 'select-mode', on: false });
  vi.restoreAllMocks();
});

/** Draws a page and waits until the frame says it is drawn: once its maps have their files. */
async function show(html: string, data: Record<string, unknown>, locale = 'en-US') {
  const before = sent('rendered').length;
  draw(`<section data-block="b">${html}</section>`, { data, locale });
  await vi.waitFor(() => expect(sent('rendered').length).toBe(before + 1));
  return page()!.querySelector<HTMLElement>('.pt-component')!;
}

const sales = source({ country: 'String', revenue: 'Int32' }, [
  ['ES', 100],
  ['España', 50],
  ['Colombia', 80],
  ['mex', 30],
  ['Atlantis', 9],
  [null, 1],
]);

describe('pt-map', () => {
  it('offers its countries as a table, largest first, and one by one with the arrow keys', async () => {
    const el = await show('<pt-map data="sales" region="country" value="revenue" format="int"></pt-map>', { sales });
    const toggle = el.querySelector<HTMLButtonElement>('.pt-data-view button')!;
    expect(text(toggle)).toBe('Show the data as a table');
    toggle.click();
    expect(Array.from(el.querySelectorAll('.pt-data-table tr')).map((tr) => Array.from(tr.children).map(text))).toEqual([
      ['Country', 'revenue'],
      ['Spain', '150'],
      ['Colombia', '80'],
      ['Mexico', '30'],
    ]);
    const host = el.querySelector<HTMLElement>('.pt-chart')!;
    expect(host.tabIndex).toBe(0);
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(lastChart().actions.at(-1)).toEqual({ type: 'showTip', seriesIndex: 0, dataIndex: 1 });
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(lastChart().actions.at(-1)).toEqual({ type: 'hideTip' });
  });

  it('finds countries by code or by name, adds up each one, and names those it cannot find', async () => {
    const el = await show('<pt-map data="sales" region="country" value="revenue" format="int" title="Revenue"></pt-map>', { sales }, 'es-ES');
    const world = maps.get('pt-map:world');
    expect(world.features).toHaveLength(176);
    const o = lastChart().option;
    const [series] = o.series;
    expect(series.map).toBe('pt-map:world');
    expect(series.data.map((d: { name: string; value: number }) => [d.name, d.value])).toEqual([
      ['ES', 150],
      ['CO', 80],
      ['MX', 30],
    ]);
    expect([o.visualMap.min, o.visualMap.max]).toEqual([30, 150]);
    // Framed on the countries with data: from Mexico to Spain.
    const [[west, north], [east, south]] = series.boundingCoords;
    expect(west).toBeLessThan(-110);
    expect(east).toBeGreaterThan(0);
    expect(north).toBeGreaterThan(40);
    expect(south).toBeLessThan(0);
    // In the page's language, and the data's words as text.
    expect(o.tooltip.formatter({ name: 'ES', data: series.data[0] })).toBe('España<br><strong>150</strong>');
    expect(o.tooltip.formatter({ name: 'FR' })).toBe('Francia');
    expect(text(el.querySelector('.pt-chart-note'))).toBe('No están en el mapa: Atlantis.');
    expect(lastChart().getDom().getAttribute('aria-label')).toBe('Mapa por países: Revenue. 3 países, de 30 a 150; el más alto España (150).');
  });

  it('finds countries named in any script, as the page’s language writes them', async () => {
    await show('<pt-map data="sales" region="country" value="revenue" format="int"></pt-map>', { sales: source({ country: 'String', revenue: 'Int32' }, [['Россия', 10], ['Германия', 5]]) }, 'ru-RU');
    expect(lastChart().option.series[0].data.map((d: { name: string }) => d.name).sort()).toEqual(['DE', 'RU']);
    await show('<pt-map data="sales" region="country" value="revenue" format="int"></pt-map>', { sales: source({ country: 'String', revenue: 'Int32' }, [['日本', 7]]) }, 'ja-JP');
    expect(lastChart().option.series[0].data.map((d: { name: string }) => d.name)).toEqual(['JP']);
  });

  it('draws the whole world when asked, and says so when no country is on the map', async () => {
    await show('<pt-map data="sales" region="country" value="revenue" focus="world"></pt-map>', { sales });
    expect(lastChart().option.series[0].boundingCoords).toBeUndefined();
    await show('<pt-map data="sales" region="country" value="revenue" focus="all"></pt-map>', { sales });
    expect(lastChart().option.series[0].boundingCoords).toBeUndefined();
    const nowhere = source({ country: 'String', revenue: 'Int32' }, [['Atlantis', 1], ['Mu', 2]]);
    const el = await show('<pt-map data="nowhere" region="country" value="revenue"></pt-map>', { nowhere });
    expect(text(el)).toContain('No country of the data is on the map: Atlantis, Mu.');
  });

  it('shows the empty state, not an Infinity scale, when no country has a number', async () => {
    const blank = source({ country: 'String', revenue: 'Int32' }, [['ES', null], ['Colombia', null]]);
    const charted = charts.length;
    const el = await show('<pt-map data="blank" region="country" value="revenue" aggregate="first"></pt-map>', { blank });
    expect(text(el.querySelector('.pt-empty'))).toBe('No data for this selection.');
    expect(charts.length).toBe(charted);
    expect(text(el)).not.toContain('Infinity');
  });

  it('decodes each country where it is', async () => {
    await show('<pt-map data="sales" region="country" value="revenue"></pt-map>', { sales });
    const spain = maps.get('pt-map:world').features.find((f: { properties: { name: string } }) => f.properties.name === 'ES');
    const points: number[][] = [];
    const collect = (c: unknown): void => {
      if (Array.isArray(c) && typeof c[0] === 'number') points.push(c as number[]);
      else if (Array.isArray(c)) c.forEach(collect);
    };
    collect(spain.geometry.coordinates);
    expect(points.length).toBeGreaterThan(10);
    for (const [lon, lat] of points) {
      expect(lon).toBeGreaterThan(-19);
      expect(lon).toBeLessThan(5);
      expect(lat).toBeGreaterThan(27);
      expect(lat).toBeLessThan(44.5);
    }
  });

  it('draws a map of regions from another plugin, finding each by code, number or any of its names', async () => {
    const byProvince = source({ province: 'String', revenue: 'Int32' }, [
      ['Madrid', 90],
      ['ES-B', 60],
      ['La Coruña', 20],
      ['Vizcaya', 15],
      ['08', 10],
      [7, 12],
      ['Atlantis', 3],
    ]);
    const el = await show('<pt-map data="p" region="province" value="revenue" map="es-provinces" format="int"></pt-map>', { p: byProvince }, 'es-ES');
    expect(maps.get('pt-map:es-provinces').features).toHaveLength(52);
    const [series] = lastChart().option.series;
    expect(series.map).toBe('pt-map:es-provinces');
    expect(series.data.map((d: { name: string; value: number }) => [d.name, d.value])).toEqual([
      ['ES-M', 90],
      ['ES-B', 70],
      ['ES-C', 20],
      ['ES-BI', 15],
      ['ES-PM', 12],
    ]);
    // Places named as the map names them, in words for regions.
    expect(lastChart().option.tooltip.formatter({ name: 'ES-C', data: series.data[2] })).toBe('A Coruña<br><strong>20</strong>');
    expect(lastChart().getDom().getAttribute('aria-label')).toBe('Mapa por regiones. 5 regiones, de 12 a 90; la más alta Madrid (90).');
    el.querySelector<HTMLButtonElement>('.pt-data-view button')!.click();
    expect(text(el.querySelector('.pt-data-table th'))).toBe('Región');
    expect(text(el.querySelector('.pt-chart-note'))).toBe('No están en el mapa: Atlantis.');
  });

  it('says how a map of regions names its places when none of the data is on it', async () => {
    const el = await show('<pt-map data="p" region="community" value="revenue" map="es-communities"></pt-map>', { p: source({ community: 'String', revenue: 'Int32' }, [['Ohio', 1]]) });
    expect(text(el)).toContain('No region of the data is on the map: Ohio. Write them as the map names them, such as');
    expect(text(el)).toMatch(/such as ES-[A-Z]{2} \(/);
  });

  it('keeps its room while its map arrives, asks for each file once, and draws only the page still shown', async () => {
    const before = sent('file-needed').length;
    const rendered = sent('rendered').length;
    draw('<section data-block="b"><pt-map data="p" region="community" value="revenue" map="es-communities"></pt-map></section>', {
      data: { p: source({ community: 'String', revenue: 'Int32' }, [['Galicia', 4]]) },
    });
    // Asked for, not yet here: the room the map will take, and the page not drawn yet.
    expect(page()!.querySelector('.pt-chart .pt-skel')).not.toBeNull();
    expect(sent('rendered').length).toBe(rendered);
    const charted = charts.length;
    // Drawn again before it arrived: only the new drawing draws, and the file was asked for once.
    await show('<pt-map data="p" region="community" value="revenue" map="es-communities" title="Again"></pt-map>', {
      p: source({ community: 'String', revenue: 'Int32' }, [['Galicia', 4]]),
    });
    expect(sent('file-needed').length - before).toBeLessThanOrEqual(1);
    expect(charts.length - charted).toBe(1);
    expect(page()!.querySelectorAll('.pt-chart')).toHaveLength(1);
    expect(text(page()!.querySelector('.pt-component-title'))).toBe('Again');
  });

  it('says which map could not be had, and asks for it again the next time', async () => {
    const el = await show('<pt-map data="sales" region="country" value="revenue" map="gone"></pt-map>', { sales });
    expect(text(el.querySelector('.pt-error'))).toBe('The map gone could not be loaded (not found).');
    const asked = sent('file-needed').filter((m) => m['src'] === '/plugin-files/maps/gone').length;
    await show('<pt-map data="sales" region="country" value="revenue" map="gone"></pt-map>', { sales });
    expect(sent('file-needed').filter((m) => m['src'] === '/plugin-files/maps/gone').length).toBe(asked + 1);
    const none = await show('<pt-map data="sales" region="country" value="revenue" map="nowhere"></pt-map>', { sales });
    expect(text(none.querySelector('.pt-error'))).toBe('The map nowhere could not be loaded (no data file named "nowhere").');
  });
});
