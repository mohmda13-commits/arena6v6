// Single-file offline build: one chunk (no dynamic-import files) so it can be inlined into one HTML that opens from disk.
import { defineConfig } from 'vite';
export default defineConfig({
  root: 'client',
  base: './',
  define: { 'import.meta.env.VITE_OFFLINE': JSON.stringify('1') },
  build: { outDir: '../dist-single', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 2000, assetsInlineLimit: 100000000,
    rolldownOptions: { input: 'client/index.html', output: { inlineDynamicImports: true } } },
});
