// Module hook for the tests that render a web UI component (they register it before importing one): Node
// reads .ts but not .tsx, so a .tsx file is turned into JavaScript with Vite's transform, already installed
// for the web build. React comes from the workspace's node_modules like in the browser bundle. ViraUI's components
// import their .css: here an empty module.
import { readFile } from 'node:fs/promises';
import type { LoadHook } from 'node:module';
import { fileURLToPath } from 'node:url';
import { transformWithOxc } from 'vite';

export const load: LoadHook = async (url, context, next) => {
  if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
  if (!url.startsWith('file:') || !url.endsWith('.tsx')) return next(url, context);
  const path = fileURLToPath(url);
  const { code } = await transformWithOxc(await readFile(path, 'utf8'), path, { jsx: { runtime: 'automatic' } });
  return { format: 'module', source: code, shortCircuit: true };
};
