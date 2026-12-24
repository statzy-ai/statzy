import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { moduleName, reachOf } from './modules';

/**
 * The pages people open most (the library, a dashboard, a shared link, the
 * sign-in page) load only what they show: the settings, the security page and
 * the assistant's chat come in their own files, when opened. A static import
 * that brings them back fails here.
 */

/** Every module a page reaches through static imports, by its name. */
const reach = (entry: string) => new Set([...reachOf(entry)].map(moduleName));

const page = (name: string) => reach(join('web/src/pages', name));
const settings = (mods: Set<string>) => [...mods].filter((m) => /^pages\/Admin[A-Z]/.test(m));

describe('what the most visited pages load', () => {
  it('the library: no settings', () => {
    expect(settings(page('Home.tsx'))).toEqual([]);
  });

  it('a dashboard: no settings, and the assistant’s chat only when it opens', () => {
    const mods = page('DashboardView.tsx');
    expect(settings(mods)).toEqual([]);
    expect(mods.has('pages/ChatPanel.tsx')).toBe(false);
  });

  it('a shared link: no settings, no chat', () => {
    const mods = page('SharedView.tsx');
    expect(settings(mods)).toEqual([]);
    expect(mods.has('pages/ChatPanel.tsx')).toBe(false);
  });

  it('a team’s settings: its members first, each other tab’s file when that tab opens', () => {
    const mods = page('AdminTeam.tsx');
    for (const tab of ['AdminGuides', 'GuideReader', 'AdminDatasets', 'AdminAudit', 'AdminComponents', 'AdminApps', 'AdminExtracts', 'AdminScheduled', 'AdminChannels', 'AdminPages', 'AdminAgents', 'TeamEvals'])
      expect(mods.has(`pages/${tab}.tsx`), tab).toBe(false);
  });

  it('a link opened as the window’s first page: none of the app around it', () => {
    const mods = new Set([...reach('web/src/main.tsx'), ...reach('web/src/startShared.tsx')]);
    for (const app of ['App.tsx', 'startApp.tsx', 'shell.tsx', 'tabs.tsx', 'Bell.tsx', 'push.ts', 'shortcuts.tsx'])
      expect(mods.has(app), app).toBe(false);
    expect(settings(mods)).toEqual([]);
    // What every page needs before it draws, and nothing more, comes with the first file: not even English's text,
    // loaded like any language's.
    const first = reach('web/src/main.tsx');
    for (const page of ['ui.tsx', 'pages/SharedView.tsx', 'api.ts']) expect(first.has(page), page).toBe(false);
    expect([...first].filter((m) => m.startsWith('locales/'))).toEqual([]);
  });

  it('the sign-in page: not the security page', () => {
    const mods = page('Login.tsx');
    expect(mods.has('pages/TwoFactor.tsx')).toBe(false);
    expect(settings(mods)).toEqual([]);
  });

  it('follows every static path: a file beside a folder of its name, re-exports, imports over several lines', () => {
    const mods = page('Home.tsx');
    expect(mods.has('api.ts')).toBe(true);
    // web/src/api.ts only re-exports its parts.
    expect(mods.has('api/client.ts')).toBe(true);
    expect([...mods].filter((m) => !/\.(ts|tsx)$/.test(m))).toEqual([]);
  });
});
