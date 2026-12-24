import type { ComponentImpl } from '../../src/shared/component-context.js';
import type { FrameFile, FromFrameMessage, ToFrameType } from '../../src/shared/frame-protocol.js';

/** How much of the chart library: what the core components draw with (echarts-basic.ts), or all of it. */
export type ChartLibrary = 'basic' | 'all';

/**
 * The chart library, listed apart by the frame's page (src/http/static.ts): asked of the parent only when a page
 * has a component that draws charts, so a page of tables and figures starts without reading a megabyte of it. A
 * server without the lighter one gives all of it.
 */
export function chartsLater(library: ChartLibrary): { library: ChartLibrary; file: FrameFile } | null {
  type Listed = { src?: unknown; v?: unknown };
  const fileOf = (c: Listed | undefined) => (c && typeof c.src === 'string' && typeof c.v === 'string' ? { src: c.src, v: c.v } : null);
  try {
    const boot = JSON.parse(document.getElementById('pt-boot')?.textContent ?? 'null') as { charts?: Listed; basicCharts?: Listed } | null;
    const basic = library === 'basic' ? fileOf(boot?.basicCharts) : null;
    if (basic) return { library: 'basic', file: basic };
    const all = fileOf(boot?.charts);
    return all && { library: 'all', file: all };
  } catch {
    return null;
  }
}

/** How much of the chart library a page's components need, if any; a component that does not say may use all of it. */
export function chartsNeeded(html: string, registry: ReadonlyMap<string, ComponentImpl>): ChartLibrary | null {
  let needed: ChartLibrary | null = null;
  for (const m of html.matchAll(/<(pt-[a-z][a-z0-9-]*)/g)) {
    const impl = registry.get(m[1]!);
    if (!impl || impl.charts === false) continue;
    if (impl.charts !== 'basic') return 'all';
    needed = 'basic';
  }
  return needed;
}

/**
 * Asks the parent for the chart library's text, as the bootstrap asks for the other scripts (the frame's policy
 * allows it by its hash), and runs it. With no answer (a parent of an older version), it loads it by address.
 */
export function loadCharts(file: FrameFile): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve();
    };
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: ToFrameType; texts?: unknown } | null;
      if (e.source !== window.parent || d?.type !== 'scripts' || !Array.isArray(d.texts) || d.texts.length !== 1 || typeof d.texts[0] !== 'string') return;
      const script = document.createElement('script');
      script.textContent = d.texts[0];
      document.head.appendChild(script);
      finish();
    };
    window.addEventListener('message', onMessage);
    window.parent.postMessage({ type: 'scripts-needed', scripts: [file] } satisfies FromFrameMessage, '*');
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMessage);
      const script = document.createElement('script');
      script.src = file.src;
      script.onload = script.onerror = finish;
      document.head.appendChild(script);
    }, 3000);
  });
}
