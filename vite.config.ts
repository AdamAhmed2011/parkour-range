import { defineConfig } from 'vite';

// Vite = the dev server that compiles the TypeScript and reloads the page on save.
export default defineConfig({
  // './' = relative asset paths, so the build works at any address,
  // including GitHub Pages (https://<user>.github.io/<repo>/).
  base: './',
  // don't watch the desktop-app build output (a locked electron.exe there crashed the dev server)
  server: { port: 8080, host: '127.0.0.1', watch: { ignored: ['**/release/**', '**/dist/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
