import { describe, expect, it } from 'vitest';
import { shippedPlugins } from '../scripts/check-plugins.js';

describe('pnpm run check:plugins', () => {
  it('checks every plugin the project ships, in plugins/ and in the gallery’s sources', () => {
    const folders = shippedPlugins();
    // The ones with components, which the unit tests draw only against a fake ECharts.
    expect(folders).toEqual(expect.arrayContaining(['plugins/core', 'plugins/funnel', 'plugins/maps', 'gallery/src/gauge']));
    // Only folders with a plugin.json: plugins/README.md is not one.
    expect(folders.every((f) => /^(plugins|gallery\/src)\/[\w-]+$/.test(f))).toBe(true);
  });
});
