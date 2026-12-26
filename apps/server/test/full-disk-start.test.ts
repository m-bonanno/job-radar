import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, it } from 'node:test';
import { pathToFileURL } from 'node:url';

// The real server started on a full disk. Loaded before it: a person with an alert to mark and a posting to discard, SQLite's
// own error at every write from there until the file `room` is there, short waits, and no network
const SRC = pathToFileURL(resolve(import.meta.dirname, '../src')).href;
const scratch = mkdtempSync(join(tmpdir(), 'job-radar-full-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
writeFileSync(join(scratch, 'disk.mjs'), `import { existsSync } from 'node:fs';
globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
const { setTimeout: wait } = globalThis;
globalThis.setTimeout = (fn, ms, ...args) => wait(fn, ms === 15 * 60_000 ? 50 : ms, ...args);
const db = await import('${SRC}/db.ts');
const { createProfile, saveProfile } = await import('${SRC}/profiles.ts');
const p = createProfile({ name: 'Alex', town: 'Rho', queries: ['segretario'] });
saveProfile({ ...p, notify: { ...p.notify, telegram: true, chatId: '-100123' } });
const { row } = db.upsertJob({ source: 'freehire', sourceId: '1', title: 'Segretario/a', location: 'Napoli', url: 'https://example.com/1' });
db.createMatch(row.id, p.id, 'segretario', null);
db.db.exec("DELETE FROM settings");
db.db.function('room', () => {
  if (!existsSync('room')) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
  return null;
});
db.db.exec("CREATE TEMP TRIGGER a BEFORE INSERT ON settings BEGIN SELECT room(); END; CREATE TEMP TRIGGER b BEFORE UPDATE ON matches BEGIN SELECT room(); END");
process.on('message', () => process.send({
  status: db.getMatch(row.id, p.id).status, alerts: db.getSetting('notifyEnabledAt:' + p.id) !== undefined, alive: db.db.prepare('SELECT COUNT(*) AS n FROM settings').get().n > 1,
}));
`);

it('stays up when it starts on a full disk, and does the rest of its start once there is room', async () => {
  const port = await new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address() as AddressInfo;
      probe.close(() => done(free));
    });
  });
  const server = spawn(process.execPath, [
    '--disable-warning=ExperimentalWarning', '--import', pathToFileURL(join(scratch, 'disk.mjs')).href, resolve(import.meta.dirname, '../src/index.ts'),
  ], {
    cwd: scratch, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      PATH: process.env.PATH ?? '', NODE_ENV: 'test', JOB_RADAR_HOME: scratch, DATA_DIR: join(scratch, 'data'), PRIVATE_DIR: join(scratch, 'private'),
      MODELS_DIR: join(scratch, 'models'), HOST: '127.0.0.1', PORT: String(port), FREEHIRE_ENABLED: 'false', NOMINATIM_ENABLED: 'false', UPDATE_CHECK: 'false', LLM_BASE_URL: 'http://127.0.0.1:9/v1',
    },
  });
  after(() => server.kill());
  let said = '';
  for (const out of [server.stdout!, server.stderr!]) out.on('data', (d) => { said += d; });
  const ask = () => new Promise<object>((done, fail) => {
    server.once('message', done);
    server.once('exit', (code) => fail(new Error(`stopped with ${code}: ${said}`)));
    server.send('?');
  });
  const until = async (seen: (now: object) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const now = await ask();
      if (seen(now)) return now;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`never: ${said}`);
  };
  await until(() => (said.match(/\[start\]/g) ?? []).length > 3);
  assert.deepEqual(await ask(), { status: 'pending', alerts: false, alive: false });
  writeFileSync(join(scratch, 'room'), '');
  // (each on a timer of its own)
  assert.ok(await until((now) => JSON.stringify(now) === '{"status":"filtered","alerts":true,"alive":true}'));
});
