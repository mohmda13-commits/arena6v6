import { defineConfig } from 'vite';
export default defineConfig({
  root: 'client',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 900 },
  server: { host: true, proxy: { '/ws': { target: 'ws://localhost:8787', ws: true }, '/mm': { target: 'http://localhost:8787' } } },
});
