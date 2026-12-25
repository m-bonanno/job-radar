import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';

// Job Radar's own AI: this server runs the llama-server the desktop app ships. Here a small Node program stands in for
// it: it answers as the router does, and writes down how it was started and what it was asked.
const dir = mkdtempSync(join(tmpdir(), 'job-radar-engine-'));
const seen = join(dir, 'seen.jsonl');
const program = join(dir, 'job-radar-ai');
writeFileSync(program, `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const say = (o) => appendFileSync(${JSON.stringify(seen)}, JSON.stringify(o) + '\\n');
const args = process.argv.slice(2);
if (args.includes('--list-devices')) { console.log('Available devices:\\n  Vulkan0: Prova (8188 MiB, 8000 MiB free)'); process.exit(); }
say({ args, env: Object.keys(process.env), cwd: process.cwd() });
require('node:http').createServer((req, res) => {
  say({ url: req.url, nice: require('node:os').getPriority() });
  if (req.url === '/die') process.exit(3);
  const open = req.url === '/health' || req.headers.authorization === 'Bearer ' + process.env.LLAMA_API_KEY;
  res.writeHead(open ? 200 : 401).end('{"data":[]}');
}).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1');
`);
chmodSync(program, 0o755);
process.env.MODELS_DIR = join(dir, 'models');
mkdirSync(process.env.MODELS_DIR);
process.env.JOB_RADAR_AI = program;
process.env.TELEGRAM_BOT_TOKEN = 'finto';

const { config } = await import('../src/config.ts');
const note = join(config.dataDir, 'ai-engine.json');
type Seen = { args?: string[]; env?: string[]; nice?: number; cwd?: string; url?: string };
const lines = (): Seen[] => (existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Seen) : []);
const starts = () => lines().filter((l) => l.args);
const until = async (what: string, ask: () => unknown) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await ask()) return;
  assert.fail(`never: ${what}`);
};
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const get = (path: string, key = config.llm.apiKey) =>
  fetch(`${config.llm.baseUrl.replace('/v1', '')}${path}`, { headers: { Authorization: `Bearer ${key}` } }).then((r) => r.status, () => 0);

describe('the graphics card the engine finds', () => {
  const line = (n: number, uma: number) => `0.00.1 D ggml_vulkan: ${n} = Scheda (driver) | uma: ${uma} | rebar: 1 | fp16: 1\n`;
  it('is the largest with its own memory, or a Mac\'s', async () => {
    const { cardMemory } = await import('../src/engine.ts');
    assert.equal(cardMemory('Available devices:\n'), 0);
    assert.equal(cardMemory(`${line(0, 0)}Available devices:\n  Vulkan0: NVIDIA GeForce RTX 5070 Ti (16303 MiB, 13226 MiB free)\n`), 16303);
    // A laptop: the processor's own graphics shows the computer's memory as its own
    assert.equal(cardMemory(`${line(0, 1)}Available devices:\n  Vulkan0: Intel(R) Iris(R) Xe Graphics (15900 MiB, 9000 MiB free)\n`), 0);
    assert.equal(cardMemory(`${line(0, 1)}${line(1, 0)}Available devices:\n  Vulkan0: AMD Radeon Graphics (RADV) (15900 MiB, 9000 MiB free)\n`
      + '  Vulkan1: NVIDIA GeForce RTX 4050 (6141 MiB, 5800 MiB free)\n'), 6141);
    assert.equal(cardMemory('Available devices:\n  MTL0: Apple M2 (10922 MiB, 10922 MiB free)\n  BLAS: Accelerate (0 MiB, 0 MiB free)\n'), 10922);
  });
});

describe("Job Radar's own AI", () => {
  let models: typeof import('../src/models.ts');
  let engine: typeof import('../src/engine.ts');
  let leftover: ReturnType<typeof spawn>;
  let ready = 0;
  before(async () => {
    // What a server that was killed leaves behind: its engine, still answering with the key in the note
    leftover = spawn(program, ['--port', '18231'], { env: { PATH: process.env.PATH, LLAMA_API_KEY: 'vecchia' }, stdio: 'ignore' });
    await until('the old engine answers', () => fetch('http://127.0.0.1:18231/health').then((r) => r.ok, () => false));
    writeFileSync(note, JSON.stringify({ pid: leftover.pid, port: 18231, key: 'vecchia' }));
    rmSync(seen);
    models = await import('../src/models.ts');
    engine = await import('../src/engine.ts');
    engine.onEngineReady(() => { ready++; });
  });
  after(() => {
    leftover.kill('SIGKILL');
    // This file's own engine: the test process ends once it is gone
    if (existsSync(note)) process.kill((JSON.parse(readFileSync(note, 'utf8')) as { pid: number }).pid, 'SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });

  it('is left alone while the person uses Ollama, then takes its place for good', async () => {
    const { setSetting, getSetting } = await import('../src/db.ts');
    setSetting('llm:server', 'ollama');
    await models.startOwnAi();
    assert.equal(engine.engineInUse(), false);
    assert.equal(config.llm.baseUrl, 'http://127.0.0.1:8080/v1');
    assert.equal(await models.useOwnAi(), undefined);
    assert.equal(engine.engineInUse(), true);
    assert.equal(getSetting('llm:server'), 'openai');
  });

  it('stops the one a killed server left behind', () => until('it is gone', () => leftover.signalCode === 'SIGKILL'));

  it('waits for the first model, proposing the one that fits the card', async () => {
    assert.equal(starts().length, 0);
    const state = await models.modelsState();
    assert.deepEqual([state.server, state.off, state.ownAi, state.current], ['llama', false, true, null]);
    assert.deepEqual(state.models.filter((m) => m.recommended).map((m) => m.id), ['Qwen3.5-9B-Q5_K_M']);
    assert.equal(await models.aiSetup(), 'no-model');
  });

  it('starts with it, by itself, with a key and none of the server\'s secrets', async () => {
    // Copied into the folder by hand, then chosen; twice at once starts one engine
    writeFileSync(join(config.modelsDir, 'Uno.gguf'), '');
    assert.deepEqual(await Promise.all([models.selectModel('Uno'), models.selectModel('Uno')]), [undefined, undefined]);
    // Asked while it starts: not down, only a moment late
    const { llmHealthy } = await import('../src/scorer.ts');
    assert.equal(ready, 0);
    assert.equal(await llmHealthy(), true);
    assert.equal(ready, 1);
    assert.equal(starts().length, 1);
    const [start] = starts();
    assert.ok(start!.env!.includes('LLAMA_API_KEY') && start!.env!.includes('PATH'));
    assert.deepEqual(start!.env!.filter((k) => /TOKEN|^JOB_RADAR/.test(k)), []);
    assert.equal(start!.cwd, config.dataDir);
    // As it was at its last question: the server gives it just after the start
    assert.equal(lines().filter((l) => l.url).at(-1)!.nice, 10);
    assert.equal(await get('/models', 'altra'), 401);
    assert.equal(await get('/models'), 200);
  });

  it('runs with the options of the Docker install', () => {
    const compose = readFileSync(resolve(import.meta.dirname, '../../../docker-compose.yml'), 'utf8');
    const script = readFileSync(resolve(import.meta.dirname, '../../../deploy/llm-router.sh'), 'utf8');
    /** Each option with its value, but for the ones that are this start's own */
    const values = (words: string[]) => words.flatMap((w, i) => {
      if (!/^--?[a-z]/.test(w)) return [];
      const value = /^-/.test(words[i + 1] ?? '-') ? '' : words[i + 1];
      return [['--port', '--cors-origins', '--models-dir', '--models-preset'].includes(w) ? w : `${w} ${value}`];
    }).sort();
    const command = /^ {2}command: \[(--host[^\]]+)\]/m.exec(compose)![1]!.split(',').map((w) => w.trim().replace(/^"|"$/g, ''));
    const router = /llama-server (--models-dir.*) \$presets/.exec(script)![1]!.split(' ');
    assert.deepEqual(values(starts()[0]!.args!), values([...command, ...router, '--models-preset', 'x']));
  });

  it('is the build of the Docker install', () => {
    const read = (file: string) => readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8');
    assert.equal(/LLAMA = '(b\d+)'/.exec(read('scripts/build-desktop.ts'))![1], /server-cuda-(b\d+)/.exec(read('docker-compose.yml'))![1]);
  });

  it('reads the folder again when it changes', async () => {
    await engine.engineRescan();
    assert.ok(lines().some((l) => l.url === '/models?reload=1'));
    assert.equal(starts().length, 1);
  });

  it('starts again when it stops by itself', async () => {
    await get('/die');
    await until('it answers again', () => ready === 2);
    assert.equal(starts().length, 2);
    assert.equal(await get('/models'), 200);
  });

  it('goes when the server goes', async () => {
    const script = `process.env.NODE_ENV = 'test'; await import('./test/setup.ts');
      const e = await import('./src/engine.ts'); await e.startEngine(() => true);
      const { config } = await import('./src/config.ts'); const { readFileSync } = await import('node:fs');
      console.log(JSON.parse(readFileSync(config.dataDir + '/ai-engine.json', 'utf8')).pid); process.exit(0);`;
    const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], {
      cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    const pid = Number(out.trim().split('\n').at(-1));
    assert.ok(pid > 0, out);
    await until('its engine is gone', () => !alive(pid));
  });
});
