// node demo/record.ts <file.json>
//
// The answers of `npm run demo` as one file, for the demo on the project's page, which runs in the visitor's browser
// with no server (apps/web/site/server.ts). Only invented data, and nothing goes out: every source is off, and the AI is
// a stand-in on this computer that only says it is there.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AppSettings, ModelsState, Profile, Status } from '../../../shared/types.ts';

const out = process.argv[2];
if (!out) throw new Error('node demo/record.ts <file.json>');

const MODEL = 'Qwen3.5-9B-Q5_K_M';

const listening = (server: ReturnType<typeof createServer>) =>
  new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)));
const ai = createServer((req, res) => {
  res.writeHead(req.method === 'GET' ? 200 : 503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok', data: [{ id: MODEL }] }));
});
const aiPort = await listening(ai);
// A free port for the demo's own server
const probe = createServer();
const port = await listening(probe);
await new Promise((done) => probe.close(done));

const dir = mkdtempSync(join(tmpdir(), 'job-radar-record-'));
const demo = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(import.meta.dirname, 'run.ts')], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    ...process.env, DEMO_DIR: dir, DEMO_PORT: String(port), AUTH_MODE: 'none', LLM_BASE_URL: `http://127.0.0.1:${aiPort}/v1`, LLM_API_KEY: '',
    LLM_MODEL: MODEL, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', OLLAMA_BASE_URL: '',
  },
});

/** The demo's server has its sources and its AI off: in the page it looks like an install that searches */
function asInUse(answers: Record<string, unknown>): void {
  const from = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
  const status = answers['/api/status'] as Status;
  for (const s of status.sources) {
    if (s.id !== 'freehire' && s.id !== 'jooble') continue;
    Object.assign(s, { enabled: true, lastRunAt: from(-20), lastOkAt: from(-20), nextRunAt: from(s.pollMinutes - 20), health: { state: 'ok', label: 'Attiva', note: null } });
  }
  status.activity.nextSearchAt = from(40);
  // One posting was sent there; the token stays empty, so nothing can be
  status.telegram = { configured: true, token: true };
  Object.assign(status.update, { enabled: true, latest: status.version, checkedAt: from(-60) });
  Object.assign(status.llm, { msPerPosting: 7000, measuring: false });
  const settings = answers['/api/settings'] as AppSettings;
  settings.freehire.enabled = true;
  settings.jooble.source = 'app';
  const models = answers['/api/models'] as ModelsState;
  models.freeGb = 100;
  for (const m of models.models) m.installed = m.id === MODEL;
  for (const p of answers['/api/profiles'] as Profile[]) {
    p.cvFiles = ['cv-alex-rossi.pdf'];
    p.notify.telegram = true;
  }
}

const url = `http://127.0.0.1:${port}`;
const get = async (path: string) => {
  const r = await fetch(url + path);
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json() as Promise<unknown>;
};

try {
  for (let i = 0; !(await fetch(`${url}/api/status`).then((r) => r.ok, () => false)); i++) {
    if (i > 120 || demo.exitCode !== null) throw new Error('The demo did not start');
    await new Promise((r) => setTimeout(r, 250));
  }
  const { matches } = await get('/api/matches?profile=demo') as { matches: { jobId: string }[] };
  const { matches: filtered } = await get('/api/matches/archive?profile=demo&bucket=filtered&limit=2000') as { matches: { jobId: string }[] };
  const paths = [
    '/api/auth', '/api/profiles', '/api/status', '/api/settings', '/api/models', '/api/notifications', '/api/matches?profile=demo',
    '/api/companies/refresh', '/api/transit/feeds', '/api/place-reports', '/api/household-ai',
    ...['ai', 'taste', 'cv-doc', 'career', 'photo', 'has-from-cv'].map((page) => `/api/profiles/demo/${page}`),
    ...[...matches, ...filtered].map((m) => `/api/matches/demo/${encodeURIComponent(m.jobId)}`),
  ];
  const answers = Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await get(path)] as const)));
  asInUse(answers);
  writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), answers }));
  console.log(`${out}: ${paths.length} answers, ${matches.length} postings`);
} finally {
  demo.kill();
  ai.close();
  await new Promise((done) => (demo.exitCode === null ? demo.once('exit', done) : done(undefined)));
  rmSync(dir, { recursive: true, force: true });
}
