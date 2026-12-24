import { describe, expect, it } from 'vitest';
import { FRAME_DATA_FILE, isFrameFile } from '../src/shared/frame-files.js';

describe('the frame files', () => {
  it('answers the frame page and its scripts, stylesheet, fonts and data files', () => {
    for (const path of [
      '/frame',
      '/static/frame/frame.js',
      '/static/frame/frame.css',
      '/static/vendor/echarts.min.js',
      '/static/vendor/echarts.basic.min.js',
      '/plugins/charts-extra/index.min.js',
      '/plugins/charts-extra/dist/v1.2/index.mjs',
      '/plugin-files/maps/world',
      '/assets/inter-latin-400-normal-BkMgQx1d.woff2',
      '/static/frame/inter-latin-700.woff2',
    ]) {
      expect(isFrameFile(path), path).toBe(true);
    }
  });

  it('refuses anything else, a climb out of a folder included', () => {
    for (const path of [
      '/',
      '/api/me',
      '/frame/',
      '/static/frame/notes.txt',
      '/plugins/charts-extra/plugin.json',
      '/plugins/charts-extra/../../data/secret.js',
      '/plugins/Charts/index.js',
      '/plugin-files/maps/World',
      '/assets/index-abc.js',
      '/assets/font.woff',
    ]) {
      expect(isFrameFile(path), path).toBe(false);
    }
  });

  it('names the plugin of a data file', () => {
    expect(FRAME_DATA_FILE.exec('/plugin-files/maps/world')?.[1]).toBe('maps');
  });
});
