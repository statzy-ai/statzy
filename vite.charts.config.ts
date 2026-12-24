import { defineConfig } from 'vite';

/**
 * The lighter chart library (web/frame/echarts-basic.ts): one classic script that sets window.echarts, as the whole
 * library's own file does. A build of its own, after the frame's: a classic script cannot share a file with another.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/web/frame',
    // The frame's files are there already.
    emptyOutDir: false,
    license: { fileName: 'licenses-charts.md' },
    rollupOptions: {
      input: 'web/frame/echarts-basic.ts',
      preserveEntrySignatures: 'strict',
      output: {
        format: 'iife',
        name: 'echarts',
        entryFileNames: 'echarts.basic.min.js',
      },
    },
  },
});
