import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';

// Local time is Italy's; the database and the profiles on a scratch folder; Telegram set up there with a fake
// bot, and fetch replaced below: nothing is ever sent
process.env.TZ = 'Europe/Rome';
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const db = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { noteStart, sendQuietDay, tellOffPeriod } = await import('../src/health.ts');
const { offMessage } = await import('../src/messages.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { sendTelegram } = await import('../src/telegram.ts');

const sent: { chat: string; text: string }[] = [];
/** Chats whose person blocked the bot */
const blocked = new Set<string>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  assert.match(String(url), /^https:\/\/api\.telegram\.org\/bot/);
  const body = JSON.parse(String(init?.body)) as { chat_id: string; text: string };
  if (blocked.has(body.chat_id)) return new Response(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }));
  sent.push({ chat: body.chat_id, text: body.text });
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
// The messages' spacing (telegram.ts) isn't waited for
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number) => realTimeout(fn, Math.min(ms ?? 0, 1))) as typeof setTimeout;
after(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realTimeout;
});
db.setSetting('secret:telegram.token', '123:fake');
db.setSetting('secret:telegram.chatId', '-100123');

const HOUR = 3_600_000;
const at = (iso: string) => Date.parse(iso);

function profile(id: string, notify: Record<string, unknown>) {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 75, ...notify },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}

describe('the time Job Radar was off', () => {
  it('is said in plain words, with the day when it is not today', () => {
    assert.equal(
      offMessage(at('2026-12-01T17:15:00Z'), at('2026-12-02T08:02:00Z')),
      '⏸️ Job Radar è rimasto spento da ieri alle 18:15 a oggi alle 09:02: ho ripreso, gli annunci di quelle ore potrebbero mancare.',
    );
    assert.match(offMessage(at('2026-11-28T17:15:00Z'), at('2026-12-02T08:02:00Z')), /da sabato 28 novembre alle 18:15 a oggi .* di quei giorni/);
  });

  it('is told once on Telegram after more than 6 hours off, never after a restart', async () => {
    // A profile with alerts on: its channel (the one in Impostazioni) is told
    profile('daily', { digestHour: 9 });
    const now = Date.now();
    db.setSetting('aliveAt', new Date(now - 20 * 60_000).toISOString());
    noteStart(now);
    await tellOffPeriod();
    assert.equal(sent.length, 0, 'a restart is not a time off');

    db.setSetting('aliveAt', new Date(now - 7 * HOUR).toISOString());
    noteStart(now);
    assert.equal(db.getSetting('aliveAt'), new Date(now).toISOString());
    await tellOffPeriod();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.chat, '-100123');
    assert.match(sent[0]!.text, /Job Radar è rimasto spento da .* a oggi alle/);
    await tellOffPeriod();
    assert.equal(sent.length, 1, 'told once');
  });

  it('is told once in each chat when one of them blocked the bot, and later when none could be reached', async () => {
    for (const chat of ['900201', '900202']) profile(`own-${chat}`, { digestHour: 9, chatId: chat });
    const chatsOf = (from: number) => sent.slice(from).map((m) => m.chat).sort();
    const now = Date.now();
    for (const [refuse, told] of [[['900201'], ['-100123', '900202']], [['-100123', '900201', '900202'], []]] as const) {
      for (const chat of refuse) blocked.add(chat);
      const from = sent.length;
      db.setSetting('aliveAt', new Date(now - 7 * HOUR).toISOString());
      noteStart(now);
      await tellOffPeriod();
      await tellOffPeriod();
      assert.deepEqual(chatsOf(from), told);
    }
    blocked.clear();
    const from = sent.length;
    await tellOffPeriod();
    assert.deepEqual(chatsOf(from), ['-100123', '900201', '900202']);
  });
});

it('a text cut in the middle of an emoji still leaves whole', async () => {
  await sendTelegram('Bar 😀'.slice(0, 5));
  assert.equal(sent.at(-1)!.text, 'Bar \ufffd');
});

describe('a quiet day', () => {
  // An AI set up (a server of one's own): a profile without any gets no quiet evening (no-ai-digest.test.ts)
  before(() => {
    config.llm.model = 'own-server';
  });
  after(() => {
    config.llm.model = 'local';
  });

  it('is told at 20:00 to a profile with a message per job that got none today, once', async () => {
    profile('instant', {});
    profile('daily', { digestHour: 9 });
    const evening = new Date();
    evening.setHours(20, 30, 0, 0);
    const afternoon = new Date(evening.getTime() - 4 * HOUR);
    const before = sent.length;

    await sendQuietDay(afternoon);
    assert.equal(sent.length, before, 'not before 20:00');
    await sendQuietDay(evening);
    assert.equal(sent.length, before + 1, 'only the profile with a message per job');
    assert.match(sent.at(-1)!.text, /^<b>Alex<\/b> · 📭 Oggi nessun annuncio nuovo con punteggio da \d+ in su\. Nessun annuncio letto/);
    await sendQuietDay(new Date(evening.getTime() + HOUR));
    assert.equal(sent.length, before + 1, 'once a day');
  });

  it('is not told when a job was sent today', async () => {
    profile('busy', {});
    const job = db.upsertJob({ source: 'freehire', sourceId: 'q1', title: 'Segretario/a', company: 'Rossi srl', location: 'Rho', url: 'https://example.com/q1' }).row;
    db.createMatch(job.id, 'busy', 'segretario', null);
    db.markNotified(job.id, 'busy', 7);
    const evening = new Date();
    evening.setHours(21, 0, 0, 0);
    const before = sent.length;
    await sendQuietDay(evening);
    assert.equal(sent.filter((m, i) => i >= before).length, 0);
  });
});
