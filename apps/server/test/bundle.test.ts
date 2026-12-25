import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { makePdf } from './pdfs.ts';

// The server in one file (scripts/bundle-server.ts, for the installer: #113) runs from an empty folder, in
// production mode as installed: it makes data/, private/ and models/ under JOB_RADAR_HOME, opens a new database,
// answers with the version written into it, serves the web page and reads a CV's PDF and a web page with the readers
// beside it. Offline: the profile it gets has no source to search (no keys, freehire off), the map and the AI are pointed
// away, and every site is a page written here. The .env it reads is the empty folder's.

const ROOT = resolve(import.meta.dirname, '../../..');
const scratch = mkdtempSync(join(tmpdir(), 'job-radar-bundle-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A port nothing listens on now */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    }).on('error', fail);
  });
}

/** The bundle run with only what it needs: not this test's environment (NODE_ENV, its folders, any key) */
function run(file: string, env: Record<string, string>) {
  return spawn(process.execPath, [file], {
    cwd: scratch,
    env: {
      PATH: process.env.PATH ?? '', HOST: '127.0.0.1', FREEHIRE_ENABLED: 'false', NOMINATIM_ENABLED: 'false', UPDATE_CHECK: 'false',
      LLM_BASE_URL: 'http://127.0.0.1:9/v1', ...env,
    },
    // Its input is a pipe, as the desktop app gives it (only that one stops when it closes)
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Loaded before the bundle: every site answers with this page, its name public to safeFetch */
const SITE = join(scratch, 'site.mjs');
writeFileSync(SITE, `import dns from 'node:dns/promises';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
http.request = (url, options, answer) => {
  const body = Readable.from([Buffer.from('<h1>Segretario/a di prova</h1><p>Agenda e telefono.</p>')]);
  queueMicrotask(() => answer(Object.assign(body, { statusCode: 200, headers: { 'content-type': 'text/html' } })));
  return { on() {}, end() {} };
};
syncBuiltinESMExports();
`);

describe('the server in one file', () => {
  const out = join(scratch, 'bundle');
  const file = join(out, 'job-radar.mjs');
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/bundle-server.ts', '--out', out, '--no-web'], {
    cwd: ROOT, env: { ...process.env, APP_VERSION: 'v9.8.7' }, stdio: 'ignore',
  });

  it('comes with the licences of the libraries inside it', () => {
    const text = readFileSync(join(out, 'licenses.txt'), 'utf8');
    for (const name of ['fastify', 'cheerio', '@fastify/static']) assert.match(text, new RegExp(`^${name} \\S+ \\(MIT\\)$`, 'm'));
    assert.match(text, /^unpdf \S+ \(MIT; carries other libraries, their licences below\)$/m);
    // The libraries unpdf carries: pdf.js (Apache 2.0) and its image decoders
    assert.match(text, /--- LICENSE_PDFJS ---\n[\s\S]*Apache License/);
    assert.ok(existsSync(join(out, 'LICENSE')));
  });

  it('reads web pages only in the reader beside it, which has no settings and no database', () => {
    // The bundler writes where each part comes from
    const has = (part: RegExp) => [join(out, 'page-reader.mjs'), file].map((f) => part.test(readFileSync(f, 'utf8')));
    assert.deepEqual(has(/^\/\/ \S*node_modules\/parse5\/dist\/parser\//m), [true, false], 'the HTML parser');
    assert.deepEqual(has(/^\/\/ \S*apps\/server\/src\/(config|db)\b/m), [false, true], 'config.ts and db.ts');
  });

  it('starts in an empty folder, makes its own, answers with its version and serves the web page', async () => {
    const home = join(scratch, 'home');
    const web = join(scratch, 'web');
    mkdirSync(web);
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>Pagina di prova</title>');
    const port = await freePort();
    const child = run(file, { JOB_RADAR_HOME: home, PORT: String(port), WEB_DIST: web, NODE_OPTIONS: `--import=${pathToFileURL(SITE).href}` });
    let output = '';
    child.stdout.on('data', (d: Buffer) => { output += d; });
    child.stderr.on('data', (d: Buffer) => { output += d; });
    try {
      const deadline = Date.now() + 20_000;
      while (!output.includes('listening on')) {
        assert.ok(Date.now() < deadline, `not listening after 20 s:\n${output}`);
        assert.equal(child.exitCode, null, `stopped:\n${output}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      const status = await fetch(`http://127.0.0.1:${port}/api/status`).then((r) => r.json()) as {
        version: string; update: { enabled: boolean; how: string };
      };
      assert.equal(status.version, '9.8.7');
      // A new version is a new download; the check is off in this test (UPDATE_CHECK=false: offline)
      assert.deepEqual([status.update.how, status.update.enabled], ['download', false]);
      for (const dir of ['data', 'private', 'models']) assert.ok(existsSync(join(home, dir)), dir);
      assert.ok(existsSync(join(home, 'data', 'job-radar.db')));
      assert.match(await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text()), /Pagina di prova/);
      // A CV's PDF is read inside the file too (pdf.js bundled in): no program to install
      const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, body: await r.json() as Record<string, unknown> }));
      const profile = await post('/api/profiles', { name: 'Alex Rossi', town: 'Borgo Inventato', queries: ['segretario/a'] });
      assert.equal(profile.status, 200, JSON.stringify(profile.body));
      const pdf = Buffer.from(makePdf([['Alex Rossi', 'Segretario/a amministrativo/a']])).toString('base64');
      const cv = await post(`/api/profiles/${String(profile.body.id)}/cv`, { fileName: 'cv.pdf', data: pdf });
      assert.equal(cv.status, 200, JSON.stringify(cv.body));
      assert.equal(cv.body.chars, 'Alex Rossi Segretario/a amministrativo/a'.length);
      // And a web page, by the reader beside the file
      const added = await post(`/api/profiles/${String(profile.body.id)}/jobs`, { text: '', url: 'http://offerte.example/1' });
      assert.equal(added.status, 200, JSON.stringify(added.body));
      assert.equal((added.body.match as { title: string }).title, 'Segretario/a di prova');
      assert.doesNotMatch(output, /error/i);
    } finally {
      child.kill();
    }
  });

  it('as the desktop app: Ollama is the AI, a new version a download, and it stops when the app closes its input', async () => {
    const port = await freePort();
    // LLM_BASE_URL empty: the desktop app's own default
    const child = run(file, { JOB_RADAR_HOME: join(scratch, 'desktop'), PORT: String(port), JOB_RADAR_PACKAGE: 'desktop', LLM_BASE_URL: '' });
    let output = '';
    child.stdout.on('data', (d: Buffer) => { output += d; });
    child.stderr.on('data', (d: Buffer) => { output += d; });
    const exited = new Promise<number | null>((done) => child.on('exit', done));
    try {
      const deadline = Date.now() + 20_000;
      // Ollama's own address, asked once the server listens (answering or not: this computer may have it)
      while (!output.includes('[llm] Ollama at http://127.0.0.1:11434:')) {
        assert.ok(Date.now() < deadline, `no Ollama line after 20 s:\n${output}`);
        assert.equal(child.exitCode, null, `stopped:\n${output}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      const status = await fetch(`http://127.0.0.1:${port}/api/status`).then((r) => r.json()) as { update: { how: string } };
      assert.equal(status.update.how, 'download');
      // The app quits (or crashes): its end of the pipe closes
      child.stdin.end();
      const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('still running after 5 s'), 5000))]);
      assert.equal(code, 0, output);
      assert.match(output, /the desktop app closed: stopping/);
    } finally {
      child.kill();
    }
  });

  it('refuses to start without JOB_RADAR_HOME: a copied file has no repository around it', async () => {
    const child = run(file, { PORT: String(await freePort()) });
    let errors = '';
    child.stderr.on('data', (d: Buffer) => { errors += d; });
    const code = await new Promise((done) => child.on('exit', done));
    assert.equal(code, 1);
    assert.match(errors, /JOB_RADAR_HOME is not set/);
  });
});
