// The server in one file, for the installer (#113): apps/server/src/index.ts and its packages bundled into
// dist/server/job-radar.mjs, with its readers beside it (pdf-worker.mjs for PDFs, run in a thread of its own, and
// page-reader.mjs for web pages, in a process of its own), the built web page in dist/server/web, LICENSE and
// licenses.txt (the libraries inside the files, whose notices the bundle drops).
// It runs on Node 24.7 or later:
//   JOB_RADAR_HOME=<folder for .env, data, private and models> node dist/server/job-radar.mjs
// Vite (already here for the web page) does the bundling: nothing is downloaded. The version is written into the
// file: APP_VERSION, else the latest release tag (no tag, no build). Options: --out <folder> (default
// dist/server; only this script's own files there are replaced), --no-web (the server only, as the smoke test does).
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { releaseVersion } from './release-version.ts';

const ROOT = resolve(import.meta.dirname, '..');
const { values } = parseArgs({ options: { out: { type: 'string' }, 'no-web': { type: 'boolean' } } });
const out = resolve(values.out ?? resolve(ROOT, 'dist/server'));
const webDist = resolve(ROOT, 'apps/web/dist');
const FILE = 'job-radar.mjs';
/** pdf.js's thread (apps/server/src/pdfWorker.ts), a file of its own beside the server's: pdf.ts finds it there */
const PDF_WORKER = 'pdf-worker.mjs';
/** The web pages' reader (apps/server/src/pageReader.ts), the same way: pages.ts finds it there */
const PAGE_READER = 'page-reader.mjs';

const v = releaseVersion(ROOT);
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
  `// Job Radar ${v}: the server in one file (scripts/bundle-server.ts), its readers beside it in ${PDF_WORKER} and ${PAGE_READER}.`,
  `// Run: JOB_RADAR_HOME=<folder> node ${FILE}. Licences of the libraries inside them: licenses.txt beside it.`,
  "import { fileURLToPath as webPath } from 'node:url';",
  `process.env.APP_VERSION = ${JSON.stringify(v)};`,
  // As in the Docker image: the Vite dev server's port is not trusted (access.ts)
  "process.env.NODE_ENV ||= 'production';",
  // Stato → «Aggiornamenti» points to the releases page: a new version is a new download
  "process.env.JOB_RADAR_PACKAGE ||= 'bundle';",
  "process.env.WEB_DIST ||= webPath(new URL('./web', import.meta.url));",
  // The desktop app's own AI, beside it (scripts/build-desktop.ts): used only where it is there (config.ts)
  "process.env.JOB_RADAR_AI ||= webPath(new URL(`./ai/job-radar-ai${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));",
  'if (!process.env.JOB_RADAR_HOME?.trim()) {',
  "  console.error('JOB_RADAR_HOME is not set: the folder for .env, data/, private/ and models/');",
  '  process.exit(1);',
  '}',
].join('\n');

// Only this script's own files are replaced: --out may name a folder with other things in it
mkdirSync(out, { recursive: true });
for (const name of [FILE, PDF_WORKER, PAGE_READER, 'web', 'licenses.txt', 'LICENSE']) rmSync(join(out, name), { recursive: true, force: true });

/** One source file and everything it imports, in one file of `out` */
const bundle = (entry: string, file: string, top?: string, external?: string[]) => build({
  configFile: false,
  root: ROOT,
  // The repository's .env holds keys: the build has no use for them
  envDir: false,
  logLevel: 'warn',
  publicDir: false,
  build: {
    ssr: resolve(ROOT, entry),
    outDir: out,
    emptyOutDir: false,
    target: 'node24',
    minify: false,
    rolldownOptions: {
      ...(external && { external }),
      output: { format: 'es', entryFileNames: file, codeSplitting: false, ...(top && { banner: top }) },
    },
  },
  // Every package goes into the file; Node's own modules (node:sqlite included) stay imports
  ssr: { noExternal: true, target: 'node' },
});
const results = [
  await bundle('apps/server/src/index.ts', FILE, banner),
  await bundle('apps/server/src/pdfWorker.ts', PDF_WORKER, `// Job Radar ${v}: the server's PDF reader (pdf.js), started by ${FILE}.`,
    // unpdf's decoder of JPEG 2000, 1.5 MB: a CV's portrait in that format is skipped (pdfWorker.ts)
    ['#pdfjs-decoders']),
  await bundle('apps/server/src/pageReader.ts', PAGE_READER, `// Job Radar ${v}: the server's reader of web pages, started by ${FILE}.`),
];

// The packages that ended up in the files, from the modules they were made of: their licences beside them
const outputs = results.flatMap((r) => (Array.isArray(r) ? r : [r])) as { output: { type: string; moduleIds?: string[] }[] }[];
const ids = outputs.flatMap((o) => o.output.flatMap((c) => (c.type === 'chunk' ? c.moduleIds ?? [] : [])));
// The bundler writes module paths with / on Windows too
const NM = '/node_modules/';
const packages = new Map<string, { name: string; version: string; license: string; text: string }>();
for (const id of ids.map((i) => i.replaceAll('\\', '/'))) {
  const at = id.lastIndexOf(NM);
  if (at < 0) continue;
  const parts = id.slice(at + NM.length).split('/');
  const dir = id.slice(0, at + NM.length) + parts.slice(0, parts[0]!.startsWith('@') ? 2 : 1).join('/');
  if (packages.has(dir)) continue;
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
  const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE'].map((f) => join(dir, f)).find(existsSync);
  // A package that carries other libraries keeps their licences in a folder of its own (unpdf: pdf.js's, Apache 2.0)
  const carried = ['licenses', join('dist', 'licenses')].map((d) => join(dir, d)).filter(existsSync)
    .flatMap((d) => readdirSync(d, { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name).sort()
      .map((f) => `--- ${f} ---\n${readFileSync(join(d, f), 'utf8').trim()}`));
  const text = [file ? readFileSync(file, 'utf8').trim() : '', ...carried].filter(Boolean).join('\n\n');
  const license = `${pkg.license ?? 'see its text'}${carried.length ? '; carries other libraries, their licences below' : ''}`;
  packages.set(dir, { name: pkg.name, version: pkg.version, license, text });
}
if (!packages.size) {
  console.error('No library found in the bundle: the licences could not be listed.');
  process.exit(1);
}
const list = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
writeFileSync(join(out, 'licenses.txt'), `${[
  `Job Radar ${v}: MIT licence, see LICENSE beside this file.`,
  `Libraries included in ${FILE}, ${PDF_WORKER} and ${PAGE_READER}, with their licences (the web page's are in web/licenses.txt):`,
  '',
  ...list.flatMap((p) => [`${'='.repeat(78)}\n${p.name} ${p.version} (${p.license})\n${'='.repeat(78)}`, p.text, '']),
].join('\n')}\n`);
copyFileSync(resolve(ROOT, 'LICENSE'), join(out, 'LICENSE'));

if (!values['no-web']) cpSync(webDist, join(out, 'web'), { recursive: true });
console.log(`${join(out, FILE)}, ${PDF_WORKER} and ${PAGE_READER} (version ${v}, ${list.length} libraries in licenses.txt)${values['no-web'] ? '' : ', web page in web/'}`);
