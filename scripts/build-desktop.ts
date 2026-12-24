// The desktop app (#113): the web page built, the one-file server (scripts/bundle-server.ts) put among the app's
// resources, the Node that runs this script copied beside the app as its server's Node (it must be an official build of
// Node 24.7 or later: setup-node in CI, or nodejs.org), then `tauri build` with the release's version. The installers
// end up in apps/desktop/src-tauri/target/release/bundle. With the project's signing key (TAURI_SIGNING_PRIVATE_KEY and
// its password, a release in CI) the packages that «Aggiorna ora» installs are made and signed too: each installer's
// .sig, and the Mac's .app.tar.gz. Needs Rust and the Tauri CLI (npm ci --prefix apps/desktop); on Linux also the
// libraries in docs/install.md.
//   npm run build:desktop [-- <tauri build options, e.g. --bundles deb --debug>]
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { releaseVersion } from './release-version.ts';

const ROOT = resolve(import.meta.dirname, '..');
const DESKTOP = join(ROOT, 'apps/desktop');
const TAURI = join(DESKTOP, 'src-tauri');
const windows = process.platform === 'win32';

function stop(text: string): never {
  console.error(text);
  process.exit(1);
}

// npm is npm.cmd on Windows, which only starts through the shell (its arguments here need no quoting)
const run = (command: string, args: string[], cwd = ROOT, env: NodeJS.ProcessEnv = process.env) =>
  execFileSync(command, args, { cwd, env, stdio: 'inherit', shell: windows && command === 'npm' });

const version = releaseVersion(ROOT) ?? stop('No version: set APP_VERSION (e.g. v1.2.3) or fetch the release tags (git fetch --tags).');
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 24 || (major === 24 && minor < 7)) stop(`Node ${process.versions.node}: the app's server needs Node 24.7 or later.`);
// The CLI's own script, run by this Node: no shell, so the JSON given to it keeps its quotes on Windows too
const cli = join(DESKTOP, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
if (!existsSync(cli)) stop('The Tauri CLI is missing: npm ci --prefix apps/desktop');

// The Rust target the app is built for: Tauri looks for the Node binary under its name with that target after it
const target = /^host: (\S+)$/m.exec(execFileSync('rustc', ['-vV']).toString())?.[1] ?? stop('rustc -vV did not say its target.');
// The Node binary's name, from tauri.conf.json (externalBin): the app's own, not «node», because the .deb puts it in
// /usr/bin, where a computer with Node installed has its own. It goes in binaries/, which git ignores
const config: { bundle: { externalBin?: string[] } } = JSON.parse(readFileSync(join(TAURI, 'tauri.conf.json'), 'utf8'));
const sidecar = config.bundle.externalBin?.[0] ?? '';
if (dirname(sidecar) !== 'binaries') stop('tauri.conf.json: externalBin should name the Node binary in binaries/.');

// Node's own licence, shipped with its binary: beside it (Windows), one folder up (nodejs.org's archives, setup-node)
// or in the system's docs (Linux packages)
const nodeLicence = [
  join(dirname(process.execPath), 'LICENSE'),
  join(dirname(dirname(process.execPath)), 'LICENSE'),
  '/usr/share/doc/nodejs/LICENSE',
].find((f) => existsSync(f)) ?? stop(`Node's LICENSE not found near ${process.execPath}: use Node from nodejs.org.`);

console.log(`Job Radar ${version} for ${target}, with Node ${process.versions.node}`);
run('npm', ['run', 'build', '-w', 'apps/web']);
run(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/bundle-server.ts', '--out', join(TAURI, 'server')], ROOT, {
  ...process.env, APP_VERSION: version,
});
copyFileSync(nodeLicence, join(TAURI, 'server', 'node-LICENSE.txt'));

const binaries = join(TAURI, 'binaries');
rmSync(binaries, { recursive: true, force: true });
mkdirSync(binaries);
const node = join(TAURI, `${sidecar}-${target}${windows ? '.exe' : ''}`);
copyFileSync(process.execPath, node);
if (!windows) chmodSync(node, 0o755);

// Emptied first: CI keeps target/ between builds, and an older version's installers would go out with the new ones
const bundles = join(TAURI, 'target', process.argv.includes('--debug') ? 'debug' : 'release', 'bundle');
rmSync(bundles, { recursive: true, force: true });

// The version comes from the release; the rest from tauri.conf.json
const signed = Boolean(process.env.TAURI_SIGNING_PRIVATE_KEY);
console.log(signed ? 'Signed for «Aggiorna ora»' : 'Not signed: no TAURI_SIGNING_PRIVATE_KEY, so no packages for «Aggiorna ora»');
const settings = { version, ...(signed && { bundle: { createUpdaterArtifacts: true } }) };
run(process.execPath, [cli, 'build', '--config', JSON.stringify(settings), ...process.argv.slice(2)], DESKTOP);

if (existsSync(bundles)) {
  for (const kind of readdirSync(bundles)) {
    for (const file of readdirSync(join(bundles, kind))) {
      const path = join(bundles, kind, file);
      const stat = statSync(path);
      if (stat.isFile()) console.log(`${path.slice(ROOT.length + 1)}  ${(stat.size / 1024 / 1024).toFixed(1)} MB`);
    }
  }
}
