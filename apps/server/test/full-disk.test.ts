import assert from 'node:assert/strict';
import { after, it } from 'node:test';

// A disk that fills up while postings wait to be judged: nothing can be saved, not even that something failed. The
// real scoring loop runs, with a fake AI and a fake Telegram; its waits are cut short and don't keep the test alive.
process.env.LLM_BASE_URL = 'http://127.0.0.1:8080/v1';
process.env.LLM_MODEL = 'prova';
process.env.TELEGRAM_BOT_TOKEN = '123456:inventato';
const { fetch: realFetch, setTimeout: realTimeout, setInterval: realInterval } = globalThis;
const ANSWER = { roles: ['Segretario/a'], reasons: [], redFlags: [], score: 81, track: 'other', trustNotes: [], trust: 90 };
let asked = 0;
let sent = 0;
/** The disk is full, or will be: from the next good score, from the next message sent */
let full = false;
let fillsAt: 'score' | 'message' | undefined;
globalThis.fetch = (async (url: unknown) => {
  const { host, pathname } = new URL(String(url));
  if (host === 'api.telegram.org') {
    if (fillsAt === 'message') full = true;
    await new Promise((r) => realTimeout(r, 60)); // more than a round of the alerts to try again
    return Response.json({ ok: true, result: { message_id: ++sent } });
  }
  if (host !== '127.0.0.1:8080') throw new TypeError('fetch failed');
  if (!pathname.endsWith('/chat/completions')) return Response.json({ data: [] });
  asked++;
  return Response.json({ choices: [{ message: { content: JSON.stringify(ANSWER) }, finish_reason: 'stop' }] });
}) as typeof fetch;
globalThis.setTimeout = ((fn: () => void, ms = 0) => realTimeout(fn, Math.min(ms, 5)).unref()) as typeof setTimeout;
globalThis.setInterval = ((fn: () => void, ms = 0) => realInterval(fn, Math.min(ms, 20)).unref()) as typeof setInterval;
after(() => {
  globalThis.fetch = realFetch;
});

const db = await import('../src/db.ts');
const { runScorer } = await import('../src/pipeline.ts');
const { createProfile, getProfile, saveProfile } = await import('../src/profiles.ts');

it('goes on trying on a full disk, asking and sending nothing, and picks up when there is room again', async (t) => {
  // SQLite's own error at every write of a setting or a match
  db.db.function('room', (status) => {
    if (full) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
    if (status === 'scored' && fillsAt === 'score') full = true;
    return null;
  });
  db.db.exec(`CREATE TEMP TRIGGER a BEFORE INSERT ON settings BEGIN SELECT room(''); END;
    CREATE TEMP TRIGGER b BEFORE UPDATE ON matches BEGIN SELECT room(NEW.status); END`);
  const profile = createProfile({ name: 'Alex', town: 'Rho', queries: ['segretario'] });
  assert.ok(typeof profile !== 'string');
  saveProfile({ ...profile, notify: { ...profile.notify, telegram: true, chatId: '-100123', minScore: 50 } });
  db.setSetting(db.profileKey('notifyEnabledAt', profile.id), '2026-01-01T00:00:00.000Z');
  const wait = (sourceId: string) => {
    const { row } = db.upsertJob({
      source: 'freehire', sourceId, title: `Segretario/a ${sourceId}`, company: 'Prova srl', location: 'Rho',
      url: `https://example.com/${sourceId}`, description: 'Accoglienza e agenda. '.repeat(20),
    });
    db.createMatch(row.id, profile.id, 'segretario', null);
    return () => db.getMatch(row.id, profile.id)!;
  };
  const log = t.mock.method(console, 'log', () => undefined);
  const failures = (part: string) => log.mock.calls.filter((c) => (c.arguments as unknown[]).includes(part)).length;
  const until = async (done: () => boolean, what: string) => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => realTimeout(r, 10));
    assert.ok(done(), what);
  };

  full = true;
  const first = wait('uno');
  const running = runScorer();
  await until(() => failures('[scorer]') > 1, 'it goes on trying');
  assert.equal(first().status, 'pending');
  assert.equal(asked, 0, 'no question to the AI, which would be lost');
  full = false;
  await until(() => first().notifiedAt !== null, 'judged, and its alert sent');
  assert.equal(sent, 1);

  // The disk fills right after a score is saved: its alert waits, written down for an app closed meanwhile, and leaves once
  fillsAt = 'score';
  const second = wait('due');
  await until(() => failures('[telegram]') > 1, 'the alert is tried again');
  assert.deepEqual([second().status, second().notifiedAt, sent], ['scored', null, 1]);
  assert.deepEqual([db.failedAlerts(profile.id).length, db.lastNotifyError()], [1, undefined], 'not a failure to show');
  fillsAt = undefined;
  full = false;
  await until(() => second().notifiedAt !== null, 'the alert left');
  await new Promise((r) => realTimeout(r, 150));
  assert.equal(sent, 2);

  // It fills while the alert is leaving: once there is room it is only marked as sent
  fillsAt = 'message';
  const third = wait('tre');
  const before = failures('[telegram]');
  await until(() => failures('[telegram]') > before + 1, 'marking it is tried again');
  assert.deepEqual([third().notifiedAt, sent], [null, 3]);
  fillsAt = undefined;
  full = false;
  await until(() => third().notifiedAt !== null, 'marked');
  await new Promise((r) => realTimeout(r, 150));
  assert.deepEqual([sent, db.failedAlerts(profile.id)], [3, []]);

  // With a daily summary none leaves on its own, not even later when the summary is turned off
  saveProfile({ ...getProfile(profile.id)!, notify: { ...getProfile(profile.id)!.notify, digestHour: 9 } });
  const fourth = wait('quattro');
  await until(() => fourth().status === 'scored', 'judged');
  assert.deepEqual([sent, db.failedAlerts(profile.id)], [3, []]);

  // Any other failure ends it, and the server with it, to be started again
  db.db.exec('DROP TRIGGER b; ALTER TABLE matches RENAME TO gone');
  await assert.rejects(running, /no such table/);
});
