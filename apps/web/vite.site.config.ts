import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The project's page (site/, `npm run build:site`): a presentation, and the app itself as a demo that runs in the browser.
// GitHub Pages serves it under /job-radar/, so every address in it is relative.

const here = import.meta.dirname;
const out = resolve(here, 'dist-site');

export default defineConfig({
  root: resolve(here, 'site'),
  publicDir: resolve(here, 'public'),
  base: './',
  // The latest release's files, for «Scarica»: `gh release view --json tagName,assets > file`, its path in SITE_RELEASE
  define: {
    __RELEASE__: process.env.SITE_RELEASE ? readFileSync(process.env.SITE_RELEASE, 'utf8') : 'null',
    // The demo's CSV is made by the server's code, which reads its time zone there
    'process.env.TZ': '"Europe/Rome"',
  },
  build: {
    outDir: out,
    emptyOutDir: true,
    target: 'es2022',
    rolldownOptions: { input: ['index.html', 'demo.html', 'annuncio.html'].map((page) => resolve(here, 'site', page)) },
  },
  plugins: [
    react(),
    {
      name: 'site-files',
      apply: 'build',
      closeBundle: () => {
        copyFileSync(resolve(here, '../../docs/screenshots/social-preview.png'), resolve(out, 'social-preview.png'));
        execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(here, '../server/demo/record.ts'), resolve(out, 'recording.json')], { stdio: 'inherit' });
        execFileSync(process.execPath, [resolve(here, 'scripts/licenses.mjs'), out], { stdio: 'inherit' });
      },
    },
  ],
});
