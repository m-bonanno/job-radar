// The server in one file, for the installer (#113): apps/server/src/index.ts and its packages bundled into
// dist/server/job-radar.mjs, with the built web page beside it in dist/server/web, LICENSE and licenses.txt (the
// libraries inside the file, whose notices the bundle drops). It runs on Node 24.7 or later:
//   JOB_RADAR_HOME=<folder for .env, data, private and models> node dist/server/job-radar.mjs
// Vite (already here for the web page) does the bundling: nothing is downloaded. The version is written into the
// file: APP_VERSION, else the latest release tag (no tag, no build). Options: --out <folder> (default
// dist/server; only this script's own files there are replaced), --no-web (the server only, as the smoke test does).
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');
const { values } = parseArgs({ options: { out: { type: 'string' }, 'no-web': { type: 'boolean' } } });
const out = resolve(values.out ?? resolve(ROOT, 'dist/server'));
const webDist = resolve(ROOT, 'apps/web/dist');
const FILE = 'job-radar.mjs';

/** APP_VERSION if given, else the latest release tag; null when neither says which release this is */
function version(): string | null {
  const given = process.env.APP_VERSION?.trim();
  if (given && given !== 'dev' && given !== 'latest') return given.replace(/^v/, '');
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim().replace(/^v/, '') || null;
  } catch {
    return null;
  }
}

const v = version();
if (!v) {
  // Without one, the file would ask git at every start, from wherever it was copied
  console.error('No version: set APP_VERSION (e.g. v1.2.3) or fetch the release tags (git fetch --tags).');
  process.exit(1);
}
if (!values['no-web'] && !existsSync(resolve(webDist, 'index.html'))) {
  console.error('The web page is not built: run `npm run build -w apps/web` first (or pass --no-web).');
  process.exit(1);
}

// Runs before anything else in the file (only Node's own modules are imported above it): the version, production
// mode, the web page beside it, and where the person's files are (an installed app passes JOB_RADAR_HOME; the
// repository's root means nothing to a copied file). NODE_ENV and WEB_DIST come from the environment, not the .env.
const banner = [
  `// Job Radar ${v}: the server in one file (scripts/bundle-server.ts). Run: JOB_RADAR_HOME=<folder> node ${FILE}`,
  '// Licences of the libraries inside it: licenses.txt beside it.',
  "import { fileURLToPath as webPath } from 'node:url';",
  `process.env.APP_VERSION = ${JSON.stringify(v)};`,
  // As in the Docker image: the Vite dev server's port is not trusted (access.ts)
  "process.env.NODE_ENV ||= 'production';",
  "process.env.WEB_DIST ||= webPath(new URL('./web', import.meta.url));",
  'if (!process.env.JOB_RADAR_HOME?.trim()) {',
  "  console.error('JOB_RADAR_HOME is not set: the folder for .env, data/, private/ and models/');",
  '  process.exit(1);',
  '}',
].join('\n');

// Only this script's own files are replaced: --out may name a folder with other things in it
mkdirSync(out, { recursive: true });
for (const name of [FILE, 'web', 'licenses.txt', 'LICENSE']) rmSync(join(out, name), { recursive: true, force: true });

const result = await build({
  configFile: false,
  root: ROOT,
  // The repository's .env holds keys: the build has no use for them
  envDir: false,
  logLevel: 'warn',
  publicDir: false,
  build: {
    ssr: resolve(ROOT, 'apps/server/src/index.ts'),
    outDir: out,
    emptyOutDir: false,
    target: 'node24',
    minify: false,
    rolldownOptions: {
      output: { format: 'es', entryFileNames: FILE, codeSplitting: false, banner },
    },
  },
  // Every package goes into the file; Node's own modules (node:sqlite included) stay imports
  ssr: { noExternal: true, target: 'node' },
});

// The packages that ended up in the file, from the modules it was made of: their licences beside it
const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; moduleIds?: string[] }[] }[];
const ids = outputs.flatMap((o) => o.output.flatMap((c) => (c.type === 'chunk' ? c.moduleIds ?? [] : [])));
const NM = `${sep}node_modules${sep}`;
const packages = new Map<string, { name: string; version: string; license: string; text: string }>();
for (const id of ids) {
  const at = id.lastIndexOf(NM);
  if (at < 0) continue;
  const parts = id.slice(at + NM.length).split(sep);
  const dir = id.slice(0, at + NM.length) + parts.slice(0, parts[0]!.startsWith('@') ? 2 : 1).join(sep);
  if (packages.has(dir)) continue;
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
  const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE'].map((f) => join(dir, f)).find(existsSync);
  packages.set(dir, { name: pkg.name, version: pkg.version, license: pkg.license ?? 'see its text', text: file ? readFileSync(file, 'utf8').trim() : '' });
}
if (!packages.size) {
  console.error('No library found in the bundle: the licences could not be listed.');
  process.exit(1);
}
const list = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
writeFileSync(join(out, 'licenses.txt'), `${[
  `Job Radar ${v}: MIT licence, see LICENSE beside this file.`,
  `Libraries included in ${FILE}, with their licences (the web page's are in web/licenses.txt):`,
  '',
  ...list.flatMap((p) => [`${'='.repeat(78)}\n${p.name} ${p.version} (${p.license})\n${'='.repeat(78)}`, p.text, '']),
].join('\n')}\n`);
copyFileSync(resolve(ROOT, 'LICENSE'), join(out, 'LICENSE'));

if (!values['no-web']) cpSync(webDist, join(out, 'web'), { recursive: true });
console.log(`${join(out, FILE)} (version ${v}, ${list.length} libraries in licenses.txt)${values['no-web'] ? '' : ', web page in web/'}`);
