// The desktop app (#113): the web page built, the one-file server (scripts/bundle-server.ts) put among the app's
// resources, the Node that runs this script copied beside the app as its server's Node (it must be an official build of
// Node 24.7 or later: setup-node in CI, or nodejs.org), llama.cpp's llama-server for its AI (downloaded once, checked),
// then `tauri build` with the release's version. The installers
// end up in apps/desktop/src-tauri/target/release/bundle, with the Mac's .app.tar.gz that «Aggiorna ora» installs there.
// A release's packages are signed by the job that attaches them (desktop.yml).
// Needs Rust and the Tauri CLI (npm ci --prefix apps/desktop); on Linux also the libraries in docs/install.md.
//   npm run build:desktop [-- <tauri build options, e.g. --bundles deb --debug>]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

// The desktop app's own AI (#370, apps/server/src/engine.ts): llama.cpp's ready-made build, the one docker-compose.yml
// pins. Vulkan drives any card on Windows and Linux; without one it runs on the processor (a library for each kind)
const LLAMA = 'b13642';
const PACKAGES: Record<string, { file: string; sha256: string; keep: RegExp }> = {
  'win32-x64': {
    file: 'win-vulkan-x64.zip', sha256: 'bc28e0f0d391e16449a807cea6ff3ab49b036aaab85c621f5e629d81a30db3b8',
    keep: /^(llama-server\.exe|(llama-server-impl|llama-common|llama|mtmd|ggml|ggml-base|ggml-vulkan|ggml-cpu-\w+|libomp)\.dll|LICENSE-LLVM-OpenMP)$/,
  },
  'linux-x64': {
    file: 'ubuntu-vulkan-x64.tar.gz', sha256: '67486149d89cde5212721e86f3fb8fa10a6f9355162f908f5e93db69fb76d1bc',
    keep: /^(llama-server|lib(llama-server-impl|ggml-vulkan|ggml-cpu-\w+)\.so|lib(llama-common|llama|mtmd|ggml|ggml-base)\.so\.\d+)$/,
  },
  'darwin-arm64': {
    file: 'macos-arm64.tar.gz', sha256: 'cd5db71ee7df422755713c3d94a3efd8d4bc4c4f58b8ec16f9dc8df11273ebcc',
    keep: /^(llama-server|libllama-server-impl\.dylib|lib(llama-common|llama|mtmd|ggml|ggml-(base|cpu|blas|metal|rpc))\.\d+\.dylib)$/,
  },
};

/** Puts llama-server and what it needs in `to`, and starts it once: a file left out stops the build here */
async function addAi(to: string): Promise<void> {
  const { file, sha256, keep } = PACKAGES[`${process.platform}-${process.arch}`] ?? stop(`No llama.cpp package for ${process.platform}-${process.arch}.`);
  const work = join(TAURI, 'target', `llama-${LLAMA}`);
  const archive = join(work, file);
  const sum = () => createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (!existsSync(archive) || sum() !== sha256) {
    mkdirSync(work, { recursive: true });
    const res = await fetch(`https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-${file}`);
    if (!res.ok) stop(`llama.cpp: HTTP ${res.status}`);
    writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
    if (sum() !== sha256) stop('llama.cpp: not the file expected (sha256).');
  }
  // Windows' own tar opens zips too (the one of Git, first in CI's PATH, doesn't)
  execFileSync(windows ? join(process.env.SystemRoot!, 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', work]);
  const from = windows ? work : join(work, `llama-${LLAMA}`);
  mkdirSync(to);
  const exe = join(to, `job-radar-ai${windows ? '.exe' : ''}`);
  // Links become the files they point to, under the name the programs ask for: Tauri would pack them twice
  for (const name of readdirSync(from).filter((f) => keep.test(f))) copyFileSync(join(from, name), /^llama-server(\.exe)?$/.test(name) ? exe : join(to, name));
  copyFileSync(join(DESKTOP, 'llama.cpp-LICENSE.txt'), join(to, 'llama.cpp-LICENSE.txt'));
  copyFileSync(join(ROOT, 'deploy', 'llm-presets.ini'), join(to, 'llm-presets.ini'));
  if (windows) {
    // Microsoft's C++ runtime, which a new Windows doesn't have, beside the programs, as Visual Studio's terms allow
    const studio = execFileSync(join(process.env['ProgramFiles(x86)']!, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
      ['-latest', '-products', '*', '-property', 'installationPath']).toString().trim();
    const redist = readFileSync(join(studio, 'VC', 'Auxiliary', 'Build', 'Microsoft.VCRedistVersion.default.txt'), 'utf8').trim();
    const x64 = join(studio, 'VC', 'Redist', 'MSVC', redist, 'x64');
    const crt = join(x64, readdirSync(x64).find((d) => /^Microsoft\.VC\d+\.CRT$/.test(d)) ?? stop('The C++ runtime was not found.'));
    for (const dll of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) copyFileSync(join(crt, dll), join(to, dll));
  }
  console.log(execFileSync(exe, ['--list-devices'], { cwd: ROOT }).toString().trim());
}

console.log(`Job Radar ${version} for ${target}, with Node ${process.versions.node}`);
run('npm', ['run', 'build', '-w', 'apps/web']);
run(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/bundle-server.ts', '--out', join(TAURI, 'server')], ROOT, {
  ...process.env, APP_VERSION: version,
});
copyFileSync(nodeLicence, join(TAURI, 'server', 'node-LICENSE.txt'));
rmSync(join(TAURI, 'server', 'ai'), { recursive: true, force: true });
await addAi(join(TAURI, 'server', 'ai'));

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
const settings = { version, bundle: { createUpdaterArtifacts: true } };
// Tauri makes what «Aggiorna ora» installs only with a key to sign it: one made now and thrown away, no app accepts it
const keys = mkdtempSync(join(tmpdir(), 'job-radar-key-'));
try {
  run(process.execPath, [cli, 'signer', 'generate', '--ci', '--password', 'once', '--write-keys', join(keys, 'once.key')], DESKTOP);
  run(process.execPath, [cli, 'build', '--config', JSON.stringify(settings), ...process.argv.slice(2)], DESKTOP, {
    ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(join(keys, 'once.key'), 'utf8'), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'once',
  });
} finally {
  rmSync(keys, { recursive: true, force: true });
}

if (existsSync(bundles)) {
  for (const kind of readdirSync(bundles)) {
    for (const file of readdirSync(join(bundles, kind))) {
      const path = join(bundles, kind, file);
      const stat = statSync(path);
      if (stat.isFile()) console.log(`${path.slice(ROOT.length + 1)}  ${(stat.size / 1024 / 1024).toFixed(1)} MB`);
    }
  }
}
