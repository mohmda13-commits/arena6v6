import { defineConfig } from 'vite';
export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 800 },
  server: { host: true, proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } } },
});
