import assert from 'node:assert/strict';
import { after, it, mock } from 'node:test';

// A laptop closed on Friday and opened on Monday with the app running: no new start, only a clock that jumps between two
// checks. The database and the profiles are on setup.ts's scratch folders, Telegram has a fake bot and fetch is replaced:
// nothing is ever sent
process.env.TZ = 'Europe/Rome';
const friday = Date.parse('2026-12-04T17:15:00Z');
mock.timers.enable({ apis: ['Date'], now: friday });
const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval };
// The checks run when the test says so, and the messages' spacing isn't waited for
let everyQuarter = () => {};
globalThis.setInterval = ((fn: () => void) => void (everyQuarter = fn)) as unknown as typeof setInterval;
globalThis.setTimeout = ((fn: () => void, ms?: number) => real.setTimeout(fn, Math.min(ms ?? 0, 1))) as typeof setTimeout;
const sent: string[] = [];
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  if (!String(url).startsWith('https://api.telegram.org/bot')) throw new TypeError('fetch failed');
  if (String(url).endsWith('/sendMessage')) sent.push((JSON.parse(String(init?.body)) as { text: string }).text);
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length + 1, username: 'prova_bot' } }));
}) as typeof fetch;
after(() => {
  Object.assign(globalThis, real);
  mock.timers.reset();
});

const db = await import('../src/db.ts');
const { deepseek } = await import('../src/deepseek.ts');
const { startHealth } = await import('../src/health.ts');
const { createProfile, saveProfile } = await import('../src/profiles.ts');
const { seal } = await import('../src/secretBox.ts');
const { updateSettings } = await import('../src/settings.ts');
const done = () => new Promise((r) => real.setTimeout(r, 100));
/** A check at this time (Rome's, in December 2026) */
const check = async (day: number, time: string) => {
  mock.timers.setTime(Date.parse(`2026-12-${String(day).padStart(2, '0')}T${time}:00+01:00`));
  everyQuarter();
  await done();
};

it('tells the time asleep when the computer wakes up, not a radar nor a source that stopped', async () => {
  db.setSetting('secret:telegram.token', '123:fake');
  assert.equal(updateSettings({ telegramWarnChatId: '123456789' }), undefined);
  db.setSetting('secret:telegram.chatId', '-100123');
  const profile = createProfile({ name: 'Alex', town: 'Rho', queries: ['segretario'] });
  assert.ok(typeof profile !== 'string');
  saveProfile({ ...profile, notify: { ...profile.notify, telegram: true } });
  db.setSetting(db.profileKey('notifyEnabledAt', profile.id), new Date(friday).toISOString());
  db.db.prepare(`INSERT INTO source_status (source, last_run_at, last_ok_at) VALUES ('freehire', ?1, ?1)`).run(new Date(friday).toISOString());
  startHealth();
  await done();
  assert.deepEqual(sent, []);
  mock.timers.setTime(Date.parse('2026-12-07T07:39:00Z'));
  everyQuarter();
  await done();
  // In the chat of the technical warnings and in the person's
  const off = '⏸️ Job Radar è rimasto spento da venerdì 4 dicembre alle 18:15 a oggi alle 08:39: ho ripreso, gli annunci di quei giorni potrebbero mancare.';
  assert.deepEqual(sent, [off, off]);
});

it('a search that stopped is told once, however many nights the laptop sleeps, and the week\'s summary says it too', async () => {
  const run = (ok: boolean) => db.recordSourceRun('freehire', { found: 0, fresh: 0, ok, ...(ok ? {} : { error: 'segretario: fetch failed' }) });
  await check(7, '09:00');
  run(true);
  const before = sent.length;
  for (const [day, time] of [[7, '14:00'], [7, '19:00'], [8, '08:00'], [8, '13:00'], [8, '18:00'], [9, '08:00'], [9, '13:00']] as const) {
    await check(day, time);
    run(false);
  }
  const stops = () => sent.slice(before).filter((t) => t.includes('Il radar è fermo da'));
  assert.deepEqual(stops(), ['⚠️ Il radar è fermo da 28 ore: chi gestisce Job Radar è stato avvisato.']);
  // Closed until Monday, before it had time to search again
  await check(14, '08:30');
  await check(14, '09:10');
  assert.equal(stops().length, 2);
  assert.match(stops()[1]!, /^📊 .*\n⚠️ Il radar è fermo da 7 giorni: /s);
});

it('a disk that stays full for hours is not the computer turned off', async () => {
  let full = false;
  db.db.function('room', () => {
    if (full) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
    return null;
  });
  db.db.exec('CREATE TEMP TRIGGER room BEFORE INSERT ON settings BEGIN SELECT room(); END');
  await check(14, '10:00');
  const before = sent.length;
  full = true;
  for (const time of ['11:00', '15:00', '17:30']) await check(14, time);
  full = false;
  await check(14, '19:00');
  assert.deepEqual(sent.slice(before).filter((t) => t.includes('spento')), []);
});

it('a finished DeepSeek credit is told as such, not as a key that stopped too', async () => {
  const bruna = createProfile({ name: 'Bruna', town: 'Rho', queries: ['segretario'] });
  assert.ok(typeof bruna !== 'string');
  saveProfile(bruna);
  db.saveProfileAi(bruna.id, 'deepseek', 'deepseek-flash', { sealed: seal(`sk-${'a'.repeat(32)}`), hint: '…aaaa' });
  db.setProfileAiProblem(bruna.id, 'Il credito DeepSeek è finito');
  deepseek.fetch = async () => Response.json({ is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.00' }] });
  const before = sent.length;
  everyQuarter();
  await done();
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1)!, /^🪫 <b>Credito DeepSeek finito/);
});
