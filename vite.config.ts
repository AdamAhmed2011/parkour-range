import { defineConfig } from 'vite';

// Vite = the dev server that compiles the TypeScript and reloads the page on save.
export default defineConfig({
  // './' = relative asset paths, so the build works at any address,
  // including GitHub Pages (https://<user>.github.io/<repo>/).
  base: './',
  server: { port: 8080, host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
