import { defineConfig } from 'vite';

// Vite = the dev server that compiles the TypeScript and reloads the page on save.
export default defineConfig({
  // './' = relative asset paths, so the build works at any address,
  // including GitHub Pages (https://<user>.github.io/<repo>/).
  base: './',
  // don't watch the desktop-app build output (a locked electron.exe there crashed the dev server)
  server: { port: 8080, host: '127.0.0.1', watch: { ignored: ['**/release/**', '**/dist/**'] } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    // three.js and the physics engine in their own files: they rarely change, so after an update
    // the browser (and the desktop / phone app) only has to fetch the game's own, much smaller file
    rollupOptions: { output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : id.includes('node_modules/cannon-es') ? 'physics' : undefined) } },
  },
});
