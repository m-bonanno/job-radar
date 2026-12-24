import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { constants, setPriority } from 'node:os';
import { dirname, resolve } from 'node:path';
import { config } from './config.ts';
import { log } from './log.ts';

// Job Radar's own AI (#370): the desktop app carries llama.cpp's llama-server (scripts/build-desktop.ts) and this server
// runs it over models/, in router mode with the options of docker-compose.yml, so nothing else has to be installed.
// Started only once there is a model, on a free port of 127.0.0.1 with a new key each time; started again when it stops
// by itself, and never left behind. Whoever's AI is Ollama, or has LLM_BASE_URL in .env, keeps that.

/** The engine running now, for a next start that finds it still there: its process, port and key */
const NOTE = resolve(config.dataDir, 'ai-engine.json');

let inUse = false;
let child: ChildProcess | undefined;
let again: NodeJS.Timeout | undefined;
let starting = false;
/** Without the graphics card: speed.ts has it slower than the processor, or not working, with the model in use */
let processor = false;
/** Over once the engine started last answers, or won't */
let answering: Promise<void> = Promise.resolve();
/** Stops in a row soon after a start */
let failures = 0;
let modelsThere: () => boolean = () => false;
let whenReady: () => void = () => undefined;

/** Just started, it takes a moment to answer: whoever asks meanwhile waits for it, a few seconds at most, instead of finding it down */
export const engineAnswering = (): Promise<void> =>
  Promise.race([answering, new Promise<void>((done) => { setTimeout(done, 5000).unref(); })]);

/** Told each time the engine answers after a start: postings waiting for it, and the open pages, needn't wait for the next look */
export const onEngineReady = (tell: () => void): void => { whenReady = tell; };

/** Job Radar's own AI is the one this server asks (running, or waiting for its first model) */
export const engineInUse = (): boolean => inUse;

/** This install has an AI of its own, in use or not */
export const engineShipped = (): boolean => config.llm.engine !== undefined;

const key = () => ({ Authorization: `Bearer ${config.llm.apiKey}` });
const origin = () => config.llm.baseUrl.replace(/\/v1$/, '');

/** What the engine gets of this server's environment: not its keys and passwords (.env) */
const environment = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^JOB_RADAR_|TOKEN|KEY|PASSWORD|CHAT_ID|EMAIL/i.test(name))),
  LLAMA_API_KEY: config.llm.apiKey,
});

/** As docker-compose.yml and deploy/llm-router.sh, which say why */
const options = (port: number): string[] => [
  '--models-dir', config.modelsDir, '--models-max', '2', '--models-memory-margin', '512',
  '--models-preset', resolve(dirname(config.llm.engine!), 'llm-presets.ini'),
  '--host', '127.0.0.1', '--port', String(port), '--fit-target', '512', '-c', '8192', '-np', '1', '--jinja',
  '--sleep-idle-seconds', '300', '--no-webui', '--no-slots', '--cors-origins', `http://127.0.0.1:${config.port}`, '--no-cors-credentials',
  ...(processor ? ['--device', 'none'] : []),
];

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done, failed) => probe.once('error', failed).listen(0, '127.0.0.1', done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
}

/** Stops it at once; the models it runs, processes of its own, stop when it goes */
function stop(): void {
  const engine = child;
  child = undefined;
  engine?.kill('SIGKILL');
  rmSync(NOTE, { force: true });
}

/** Says so once the engine just started answers; gives up when it stops, or after a minute */
async function tellReady(engine: ChildProcess): Promise<void> {
  for (const end = Date.now() + 60_000; child === engine && Date.now() < end; await new Promise((done) => setTimeout(done, 250))) {
    if (await fetch(`${origin()}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) return whenReady();
  }
}

async function launch(): Promise<void> {
  again = undefined;
  // Asked twice at once (a model chosen as a download ends): one is enough, and a second would never be stopped
  if (starting) return;
  starting = true;
  let answers: () => void = () => undefined;
  answering = new Promise((done) => { answers = done; });
  const started = Date.now();
  let said = '';
  let engine: ChildProcess | undefined;
  const gone = (why: string) => {
    if (child !== engine) return;
    child = undefined;
    failures = Date.now() - started > 60_000 ? 1 : failures + 1;
    const wait = Math.min(1000 * 2 ** (failures - 1), 300_000);
    log(`[ai] stopped (${why}), starting it again in ${wait / 1000} s${failures === 1 ? `. Its last words:\n${said.trim()}` : ''}`);
    again = setTimeout(() => void launch(), wait);
    again.unref();
  };
  try {
    const port = await freePort();
    config.llm.baseUrl = `http://127.0.0.1:${port}/v1`;
    // Not in its own folder: Windows couldn't replace that in an update
    engine = spawn(config.llm.engine!, options(port), { cwd: config.dataDir, env: environment(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child = engine;
    const hear = (words: Buffer) => { said = (said + words).slice(-2000); };
    engine.stdout?.on('data', hear);
    engine.stderr?.on('data', hear);
    engine.on('error', (err) => gone(err.message));
    engine.on('exit', (code, signal) => gone(String(signal ?? code)));
    if (!engine.pid) return;
    writeFileSync(NOTE, JSON.stringify({ pid: engine.pid, port, key: config.llm.apiKey }));
    // The computer stays usable while the AI works on the processor; the models it starts are like it
    setPriority(engine.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    log(`[ai] started on 127.0.0.1:${port}`);
  } catch (err) {
    // Windows says so at once when an antivirus stops a program
    if (!engine?.pid) gone(err instanceof Error ? err.message : String(err));
  } finally {
    starting = false;
    if (engine?.pid) void tellReady(engine).finally(answers);
    else answers();
  }
}

/** The engine of a server that was killed, or crashed, is still there: it is known by its key, which only it asks for */
async function stopLeftover(): Promise<void> {
  try {
    const last = JSON.parse(readFileSync(NOTE, 'utf8')) as { pid: number; port: number; key: string };
    const ask = async (headers?: Record<string, string>) =>
      (await fetch(`http://127.0.0.1:${last.port}/models`, { headers, signal: AbortSignal.timeout(2000) })).status;
    if (await ask() === 401 && await ask({ Authorization: `Bearer ${last.key}` }) === 200) process.kill(last.pid, 'SIGKILL');
  } catch {
    // No note, or nobody there: nothing was left
  }
  rmSync(NOTE, { force: true });
}

/**
 * Makes Job Radar's own AI the one in use, when this install has it: started now if `models` says there is one, else
 * by engineRescan() once one is downloaded. `onProcessor`: as engineOnProcessor() left it
 */
export async function startEngine(models: () => boolean, onProcessor = false): Promise<void> {
  if (!config.llm.engine || inUse) return;
  inUse = true;
  processor = onProcessor;
  modelsThere = models;
  await stopLeftover();
  config.llm.apiKey = randomBytes(32).toString('hex');
  // Its own address from now on, also with nobody there yet: never Ollama's
  config.llm.baseUrl = `http://127.0.0.1:${await freePort()}/v1`;
  process.once('exit', stop);
  void engineCard();
  if (models()) await launch();
}

/** With the processor alone, or with the graphics card too: another choice starts the engine again. Over once it answers */
export async function engineOnProcessor(only: boolean): Promise<void> {
  if (processor === only) return;
  processor = only;
  // Starting now or in a moment: with the other choice perhaps, so again
  await answering;
  clearTimeout(again);
  stop();
  await launch();
  return answering;
}

/** The models folder changed: the engine reads it again, or starts with its first model. Over once it knows it */
export async function engineRescan(): Promise<void> {
  if (!child) {
    if (modelsThere() && !again) await launch();
    return answering;
  }
  await answering;
  const asked = child;
  const read = await fetch(`${origin()}/models?reload=1`, { headers: key(), signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
  // It starts again by itself, and reads the folder then
  if (!read && child === asked) child?.kill('SIGKILL');
}

/** Has the engine let go of a model before its file is deleted: Windows doesn't delete a file in use */
export async function engineUnload(model: string): Promise<void> {
  if (!child) return;
  await fetch(`${origin()}/models/unload?wait=1`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...key() }, body: JSON.stringify({ model }), signal: AbortSignal.timeout(20_000),
  }).catch(() => undefined);
}

/**
 * The memory of the largest graphics card in what `llama-server -v --list-devices` says, MiB; 0 without one. One that
 * borrows the computer's memory («uma: 1», inside most laptops' processors) is no faster than the processor: left out.
 * A Mac's (Metal) borrows it too, and is fast
 */
export function cardMemory(text: string): number {
  const borrowing = [...text.matchAll(/ggml_vulkan: (\d+) = .*\| uma: 1 /g)].map((m) => `Vulkan${m[1]}`);
  const cards = [...text.matchAll(/^\s+(\w+): .+ \((\d+) MiB, \d+ MiB free\)/gm)].filter((m) => !borrowing.includes(m[1]!));
  return Math.max(0, ...cards.map((m) => Number(m[2])));
}

let devices: Promise<string> | undefined;
/** What the engine says of this computer's graphics cards, asked once */
const cards = (): Promise<string> => (devices ??= new Promise<string>((done) => {
  execFile(config.llm.engine!, ['-v', '--list-devices'], { cwd: config.dataDir, env: environment(), timeout: 20_000, windowsHide: true },
    (_err, out, errors) => done(`${errors}\n${out}`));
}).catch(() => ''));

/** The memory of this computer's graphics card for the engine, MiB (0: none) */
export const engineCard = async (): Promise<number> => cardMemory(await cards());

/** The engine has a graphics card to use, one that borrows the computer's memory included */
export const engineSeesCard = async (): Promise<boolean> => /^\s+\w+: .+ \(\d+ MiB, \d+ MiB free\)/m.test(await cards());
