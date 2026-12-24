import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { englishForMissing } from './vite.texts';

/** The web app. The server serves dist/web; in development, Vite proxies API calls to it. */
export default defineConfig({
  root: 'web',
  plugins: [react(), englishForMissing()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: false,
    assetsDir: 'assets',
    // The licenses of what is bundled, which ask to go with it.
    license: { fileName: 'licenses.md' },
    rollupOptions: {
      output: {
        // The texts' files say their language and part: every language has a file of each name.
        chunkFileNames: (chunk) => {
          const text = /[\\/]locales[\\/](\w+)[\\/](\w+)\.ts$/.exec(chunk.facadeModuleId ?? '');
          return text ? `assets/text-${text[1]}-${text[2]}-[hash].js` : 'assets/[name]-[hash].js';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4000',
      '/frame': 'http://127.0.0.1:4000',
      '/static': 'http://127.0.0.1:4000',
      '/plugins': 'http://127.0.0.1:4000',
      '/mcp': 'http://127.0.0.1:4000',
      // Pages made outside the platform (their files, in a sandbox of their own) and the link that stops deliveries.
      '^/page/': 'http://127.0.0.1:4000',
      '^/unsubscribe/': 'http://127.0.0.1:4000',
    },
  },
});
