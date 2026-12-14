import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SURFACES } from '../../src/shared/design';
import { THEME_COLORS } from '../../web/src/theme';

/*
 * The platform's colours are written in several places that cannot import one another: the app's stylesheet,
 * the dashboards' frame, the script that sets the theme before the app loads, the page's head and manifest, and
 * the surfaces the design systems' colours are checked on. They are compared here, so one changed alone fails.
 */

const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');

type Theme = 'light' | 'dark';

/** The custom properties of a stylesheet's :root and dark :root, each var() of the same block resolved. */
function tokens(path: string): Record<Theme, Record<string, string>> {
  const css = read(path);
  const out: Record<Theme, Record<string, string>> = { light: {}, dark: {} };
  for (const [, selector, body] of css.matchAll(/^(:root(?:\[data-theme='dark'\])?)\s*\{([^}]*)\}/gm)) {
    const theme: Theme = selector!.includes('dark') ? 'dark' : 'light';
    for (const [, name, value] of body!.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[theme][name!] ??= value!.trim();
  }
  const resolved = (theme: Theme, value: string): string =>
    value.replace(/var\((--[\w-]+)\)/g, (whole, name: string) => {
      const own = out[theme][name] ?? out.light[name];
      return own === undefined ? whole : resolved(theme, own);
    });
  for (const theme of ['light', 'dark'] as const) for (const name of Object.keys(out[theme])) out[theme][name] = resolved(theme, out[theme][name]!);
  return out;
}

const app = tokens('web/src/styles.css');
const frame = tokens('web/frame/frame.css');

/** Tokens the app and the dashboards mean differently, on purpose. */
const APART: Record<string, string> = {
  '--bg': "the app's page is its surface; a dashboard is drawn on a canvas a step darker, its blocks standing out",
  '--warn': 'in the app a warning is the orange signal, always with its icon; a dashboard tells a warning (amber) from bad (orange)',
  '--warn-soft': 'as --warn',
  '--shadow-md': "a dashboard's popovers sit closer to the page than the app's menus",
};

describe('the colour tokens', () => {
  it('are the same in the app and the dashboards, but for those meant apart', () => {
    for (const theme of ['light', 'dark'] as const) {
      const shared = Object.keys(app[theme]).filter((name) => name in frame[theme] && !(name in APART));
      expect(shared.length).toBeGreaterThan(theme === 'light' ? 15 : 8);
      expect(Object.fromEntries(shared.map((name) => [name, frame[theme][name]]))).toEqual(Object.fromEntries(shared.map((name) => [name, app[theme][name]])));
    }
    // Each one kept apart is still set in both, so the list says something true.
    for (const name of Object.keys(APART)) {
      expect(app.light[name], name).toBeDefined();
      expect(frame.light[name], name).toBeDefined();
      expect(frame.light[name]).not.toBe(app.light[name]);
    }
  });

  it('give the phone’s browser bar the frame of the app in each theme, from the first paint', () => {
    expect(THEME_COLORS).toEqual({ light: app.light['--frame'], dark: app.dark['--frame'] });
    const early = read('web/public/theme.js');
    expect(early).toContain(`theme === 'dark' ? '${THEME_COLORS.dark}' : '${THEME_COLORS.light}'`);
    expect(read('web/index.html')).toContain(`<meta name="theme-color" content="${THEME_COLORS.light}" />`);
    const manifest = JSON.parse(read('web/public/manifest.webmanifest')) as { theme_color: string; background_color: string };
    expect([manifest.theme_color, manifest.background_color]).toEqual([THEME_COLORS.light, THEME_COLORS.light]);
  });

  it('check a design system’s colours on the surfaces dashboards are drawn on', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(SURFACES[theme]).toEqual({ bg: frame[theme]['--bg'], surface: frame[theme]['--surface'], sunken: frame[theme]['--sunken'] });
    }
  });
});
