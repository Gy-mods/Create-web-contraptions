import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the site works at https://<user>.github.io/<repo>/ without knowing the name.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
  worker: { format: 'es' },
});
