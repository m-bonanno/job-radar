import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    {
      // The first paint waits for the script that sets the theme kept on this device (main.tsx): no flash of another
      // one. Written in index.html itself, the attribute is lost in the build
      name: 'theme-before-paint',
      apply: 'build',
      transformIndexHtml: { order: 'post', handler: (html) => html.replace('<script type="module"', '<script type="module" blocking="render"') },
    },
  ],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4317' },
  },
});
