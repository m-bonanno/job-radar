// CI check of the Windows installer (desktop.yml, on GitHub's Windows machine): what a person does, since the project's
// own computers have no Windows. The release people have now is installed and opened; the new installer runs over it
// while it is open; the new app opens its window on the page, quits, and is uninstalled, leaving the person's data.
// No sources, no maps, no AI model: nothing is searched, and the one posting added is the project's own page. A picture
// of the open window goes to OUT, to look at.
//   node scripts/try-windows.ts OLD_INSTALLER NEW_INSTALLER OUT
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';

const [before, after, out] = process.argv.slice(2).map((p) => resolve(p)) as [string, string, string];
const ID = 'io.github.m-bonanno.job-radar';
const HOME = join(process.env.APPDATA!, ID);
const LOG = join(process.env.LOCALAPPDATA!, ID, 'logs', 'server.log');
const DIR = join(process.env.LOCALAPPDATA!, 'Job Radar');
const EXE = join(DIR, 'job-radar.exe');
const ASSETS = join(DIR, 'server', 'web', 'assets');
const DEBUG_PORT = 9333;

const powershell = (command: string) => execFileSync('pwsh', ['-NoProfile', '-Command', command], { encoding: 'utf8', timeout: 60_000 }).trim();
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function check(what: string, ok: unknown) {
  console.log(`${ok ? 'ok' : 'FAILED'}: ${what}`);
  if (ok) return;
  if (existsSync(LOG)) console.log(readFileSync(LOG, 'utf8').slice(-3000));
  process.exit(1);
}

/** What `ask` answers, asked again until it is something, or undefined after `seconds` */
async function until<T>(seconds: number, ask: () => T | Promise<T>): Promise<T | undefined> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) {
    const answer = await ask();
    if (answer) return answer;
  }
  return undefined;
}

const answers = () => new Promise<boolean>((done) => {
  const socket = createConnection(4317, '127.0.0.1', () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});
const processes = () => powershell("(Get-Process -Name 'job-radar*' -ErrorAction SilentlyContinue).Name -join ' '");

function picture() {
  powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
    [System.Drawing.Graphics]::FromImage($image).CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)
    $image.Save('${join(out, 'open.png')}')`);
}

/** Runs JavaScript in the app's window, through WebView2's debugging port, once the window shows the page */
async function inWindow(expression: string): Promise<unknown> {
  const page = await until(60, async () => {
    const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json() as Promise<{ url: string; webSocketDebuggerUrl: string }[]>, () => []);
    return targets.find((t) => t.url.startsWith('http://127.0.0.1:4317'));
  });
  check('the window shows the page', page);
  const socket = new WebSocket(page!.webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });
  const run = async (code: string) => {
    const reply = new Promise<string>((done) => { socket.onmessage = (e) => done(String(e.data)); });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true } }));
    return JSON.parse(await reply).result?.result;
  };
  // The address is there before the page: a request made too soon has no site to go to
  await until(30, async () => (await run("document.readyState === 'complete' && location.host !== ''"))?.value);
  const answer = await run(expression);
  socket.close();
  if (answer?.value === undefined || answer.subtype === 'error') console.log(`The page answered: ${JSON.stringify(answer)}`);
  return answer?.value;
}

const start = () => spawn(EXE, [], { detached: true, stdio: 'ignore' }).unref();

mkdirSync(out, { recursive: true });
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, '.env'), 'FREEHIRE_ENABLED=false\r\nNOMINATIM_ENABLED=false\r\nUPDATE_CHECK=false\r\n');
// The app sets WebView2's arguments itself: only the policy adds one to them
powershell(`New-Item 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments' -Force |
  New-ItemProperty -Name 'job-radar.exe' -Value '--remote-debugging-port=${DEBUG_PORT} --remote-allow-origins=*' -Force`);

execFileSync(before, ['/S'], { timeout: 120_000 });
start();
check('the current release opens', await until(90, answers));
const made = `fetch('/api/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Nicolò', town: 'Bologna', queries: ['impiegato'] }) }).then((r) => r.status)`;
check('a profile is made', await inWindow(made) === 200);

const left = join(ASSETS, 'left-by-an-old-version.js');
writeFileSync(left, '');
execFileSync(after, ['/S'], { timeout: 120_000 });
check('the new installer closed the open app', !processes());
check('no files of the old version are left', !existsSync(left) && readdirSync(ASSETS).length);

start();
check('the new version opens', await until(90, answers));
const seen = `fetch('/api/profiles').then((r) => r.json()).then((p) => [document.documentElement.dataset.desktop, p[0]?.name].join(' '))`;
check('on Windows, with the profile made before', await inWindow(seen) === 'windows Nicolò');
await sleep(2000);
picture();
// A posting added by its link: its page is read by a program of its own, which the server must be able to start here too
const added = `fetch('/api/profiles').then((r) => r.json()).then(([p]) => fetch('/api/profiles/' + p.id + '/jobs', { method: 'POST',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://m-bonanno.github.io/job-radar/' }) }))
  .then((r) => r.json()).then((answer) => answer.match?.title ?? answer.error)`;
const title = String(await inWindow(added));
// The app's own AI (#370): its program finds its libraries, and the page proposes a model for it
check('its AI can run', spawnSync(join(DIR, 'server', 'ai', 'job-radar-ai.exe'), ['--version'], { stdio: 'inherit', timeout: 60_000 }).status === 0);
const own = `fetch('/api/models').then((r) => r.json()).then((s) => [s.server, s.off, s.ownAi, s.models.find((m) => m.recommended)?.id].join(' '))`;
check('its AI waits for a model, the light one without a graphics card', /^llama false true Qwen3\.5-4B/.test(String(await inWindow(own))));
await inWindow("fetch('/api/desktop/quit', { method: 'POST' }).then((r) => r.status)");
check('it quits, its server too', await until(20, () => !processes()));

execFileSync(join(DIR, 'uninstall.exe'), ['/S'], { timeout: 60_000 });
check('uninstalled, nothing left in its folder', await until(40, () => !existsSync(DIR)));
check("the person's data stay", existsSync(join(HOME, 'data', 'job-radar.db')));
// Last, for the page may be down: the other checks are made by then
check(`a web page was read: ${title}`, title.startsWith('Job Radar'));
