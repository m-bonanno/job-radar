import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

// Which Telegram chat gets what: the technical warnings go to «Avvisi tecnici» (none by default), the job
// seeker's channel only hears when alerts stop. The database and the profiles are on the scratch folders of
// test/setup.ts; Telegram is set up with a fake bot and fetch is replaced below: nothing is ever sent.
process.env.TZ = 'Europe/Rome';
const db = await import('../src/db.ts');
const { sendDigest } = await import('../src/bot.ts');
const { noteStart, sendQuietDay, sendWarnings, sendWeekly, tellOffPeriod, tellStopped } = await import('../src/health.ts');
const { getProfile, saveProfile, validateProfile } = await import('../src/profiles.ts');
const { seal } = await import('../src/secretBox.ts');
const { updateSettings } = await import('../src/settings.ts');

const sent: { chat: string; text: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  assert.match(String(url), /^https:\/\/api\.telegram\.org\/bot[^/]+\/sendMessage$/);
  const body = JSON.parse(String(init?.body)) as { chat_id: string; text: string };
  sent.push({ chat: body.chat_id, text: body.text });
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
// The seconds the send queue waits between two messages are skipped: nothing reaches Telegram here
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, _ms?: number) => realSetTimeout(fn, 0)) as typeof setTimeout;
after(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realSetTimeout;
});

const HOUR = 3_600_000;
const CHANNEL = '-1001111111111';
const OWN_CHANNEL = '-1002222222222';
const INSTALLER = '123456789';
db.setSetting('secret:telegram.token', '123:fake');
db.setSetting('secret:telegram.chatId', CHANNEL);

function profile(id: string, notify: Record<string, unknown>) {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 75, ...notify },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}
// Two job seekers: one on the channel set in Impostazioni, one on a channel of their own
profile('anna', {});
profile('bruno', { chatId: OWN_CHANNEL });

/** The messages sent from `from` on, by chat */
const since = (from: number) => sent.slice(from);
const chats = (from: number) => since(from).map((m) => m.chat).sort();

describe('technical warnings', () => {
  it('go nowhere on Telegram until «Avvisi tecnici» is chosen: they show on Stato', async () => {
    db.recordSourceRun('freehire', { found: 0, fresh: 0, ok: false, error: 'segretario: fetch failed' });
    const before = sent.length;
    await sendWarnings();
    assert.equal(sent.length, before);
  });

  it('go only to that chat, once a day per problem', async () => {
    assert.equal(updateSettings({ telegramWarnChatId: INSTALLER }), undefined);
    const before = sent.length;
    await sendWarnings();
    assert.ok(chats(before).length > 0 && chats(before).every((c) => c === INSTALLER), chats(before).join());
    assert.ok(since(before).some((m) => /Job Radar ha un problema<\/b>\nfreehire: nessuna ricerca riuscita finora/.test(m.text)));
    const told = sent.length;
    await sendWarnings();
    assert.equal(sent.length, told, 'once a day');
  });
});

describe('alerts stopped', () => {
  it('are told on each job seeker\'s channel once, in one plain line', async () => {
    db.recordSourceRun('freehire', { found: 4, fresh: 1, ok: true });
    const start = Date.now();
    const before = sent.length;
    await tellStopped(start + 2 * HOUR);
    assert.equal(sent.length, before, 'a few hours without postings is not a stop');

    await tellStopped(start + 26 * HOUR);
    assert.deepEqual(chats(before), [CHANNEL, OWN_CHANNEL]);
    for (const m of since(before)) assert.equal(m.text, "⚠️ Il radar è fermo da 26 ore: chi gestisce Job Radar è stato avvisato.");
    await tellStopped(start + 28 * HOUR);
    assert.equal(sent.length, before + 2, 'once per stop');
  });

  it('keep the quiet-day line away, since it says the radar works', async () => {
    const evening = new Date(Date.now() + 26 * HOUR);
    evening.setHours(21, 0, 0, 0);
    const before = sent.length;
    await sendQuietDay(evening);
    assert.equal(sent.length, before);
  });

  it('are forgotten when the radar works again, and the next stop asks the job seeker to tell the installer', async () => {
    await tellStopped(Date.now());
    assert.equal(db.getSetting(db.profileKey('stoppedTold', 'anna')), '');
    assert.equal(updateSettings({ telegramWarnChatId: '' }), undefined);
    const before = sent.length;
    await tellStopped(Date.now() + 30 * HOUR);
    assert.deepEqual(chats(before), [CHANNEL, OWN_CHANNEL]);
    assert.equal(sent.at(-1)!.text, "⚠️ Il radar è fermo da 30 ore: avvisa chi gestisce Job Radar.");
    await tellStopped(Date.now());
  });

  it('are not told where the technical warnings already go', async () => {
    assert.equal(updateSettings({ telegramWarnChatId: OWN_CHANNEL }), undefined);
    const before = sent.length;
    await tellStopped(Date.now() + 30 * HOUR);
    assert.deepEqual(chats(before), [CHANNEL]);
    await tellStopped(Date.now());
    assert.equal(updateSettings({ telegramWarnChatId: INSTALLER }), undefined);
  });
});

/** The next Monday at 10:00, Italian time, from tomorrow on (Job Radar has been running for a while by then) */
const monday = () => {
  const d = new Date(Date.now() + 24 * HOUR);
  d.setHours(10, 0, 0, 0);
  while (new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Rome', weekday: 'short' }).format(d) !== 'Mon') d.setDate(d.getDate() + 1);
  return d;
};

describe('the weekly summary', () => {
  const lastOk = (at: number) => db.db.prepare('UPDATE source_status SET last_ok_at = ?, last_run_at = ? WHERE source = ?')
    .run(new Date(at).toISOString(), new Date(at).toISOString(), 'freehire');

  it('goes to the job seeker, with whether the radar works and no technical problems', async () => {
    const day = monday();
    lastOk(day.getTime() - HOUR);
    const before = sent.length;
    await sendWeekly(day);
    assert.deepEqual(chats(before), [CHANNEL, OWN_CHANNEL]);
    for (const m of since(before)) {
      assert.match(m.text, /La settimana di Job Radar[\s\S]*\n✅ Il radar funziona\.$/);
      assert.doesNotMatch(m.text, /Stato|problem/);
    }
  });

  it('says when the radar is stopped', async () => {
    const day = monday();
    lastOk(day.getTime() - 30 * HOUR);
    for (const id of ['anna', 'bruno']) db.setSetting(db.profileKey('weekly', id), '');
    const before = sent.length;
    await sendWeekly(day);
    assert.match(sent.at(-1)!.text, /\n⚠️ Il radar è fermo da 30 ore: chi gestisce Job Radar è stato avvisato\.$/);
    assert.equal(sent.length, before + 2);
  });

  it('goes out later in the week when the computer was off on Monday, once, not for whoever turned alerts on since', async () => {
    const day = monday();
    const wednesday = new Date(day.getTime() + 45 * HOUR);
    lastOk(day.getTime() + 44 * HOUR);
    const enabledAt = db.profileKey('notifyEnabledAt', 'anna');
    const [was, before] = [db.getSetting(enabledAt), sent.length];
    db.setSetting(enabledAt, new Date(day.getTime() + 24 * HOUR).toISOString());
    for (const id of ['anna', 'bruno']) db.setSetting(db.profileKey('weekly', id), '');
    await sendWeekly(new Date(day.getTime() - 2 * HOUR));
    assert.equal(sent.length, before, 'before its hour on Monday');
    await sendWeekly(wednesday);
    await sendWeekly(new Date(wednesday.getTime() + 24 * HOUR));
    assert.deepEqual(chats(before), [OWN_CHANNEL]);
    db.setSetting(enabledAt, was ?? '');
  });

  it('counts the applications to follow up, not for whoever turned the reminders off («Mai»)', async () => {
    profile('anna', { followUpDays: 0 });
    const { row } = db.upsertJob({ source: 'freehire', sourceId: 'w1', title: 'Segretario/a', url: 'https://example.com/w1' });
    for (const id of ['anna', 'bruno']) {
      db.createMatch(row.id, id, 'segretario', null);
      db.setUserState(row.id, id, 'applied');
    }
    const before = sent.length;
    // Some weeks after the application was sent
    const day = new Date(monday().getTime() + 28 * 24 * HOUR);
    lastOk(day.getTime() - HOUR);
    await sendWeekly(day);
    profile('anna', {});
    const told = (chat: string) => since(before).find((m) => m.chat === chat)!.text;
    assert.match(told(OWN_CHANNEL), /\n⏰ Da sollecitare: 1\n/);
    assert.doesNotMatch(told(CHANNEL), /sollecitare/);
  });
});

describe('a profile whose AI on the internet stopped', () => {
  const CREDIT = 'Il credito Anthropic è finito: ricaricalo nella console di Anthropic';
  /** The evening line, the daily summary and Monday's, as the profile with that AI gets them */
  async function told(): Promise<string[]> {
    const before = sent.length;
    const evening = monday();
    evening.setHours(21, 0, 0, 0);
    // A posting read that day, for nobody here: the radar works
    const { row } = db.upsertJob({ source: 'freehire', sourceId: 'read', title: 'Barista', url: 'https://example.com/read' });
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(evening.toISOString(), row.id);
    for (const mark of ['quietDay', 'digestSentOn', 'weekly'] as const) db.setSetting(db.profileKey(mark, 'bruno'), '');
    db.setSetting(db.profileKey('weekly', 'anna'), '');
    await sendQuietDay(evening);
    await sendWeekly(evening);
    profile('bruno', { chatId: OWN_CHANNEL, digestHour: 9 });
    await sendDigest(getProfile('bruno')!, evening);
    profile('bruno', { chatId: OWN_CHANNEL });
    return since(before).filter((m) => m.chat === OWN_CHANNEL).map((m) => m.text);
  }

  it('is a problem for the technical warnings chat, and its person never reads that the radar works', async () => {
    db.saveProfileAi('bruno', 'anthropic', 'claude-haiku-5-5', { sealed: seal(`sk-ant-${'k'.repeat(32)}`), hint: '…kkkk' });
    const well = await told();
    assert.equal(well.length, 3);
    for (const text of well) assert.match(text, /Il radar funziona/);

    db.setProfileAiProblem('bruno', CREDIT);
    const before = sent.length;
    await sendWarnings();
    assert.deepEqual(since(before).filter((m) => m.text.includes(CREDIT)).map((m) => m.chat), [INSTALLER]);
    const stopped = await told();
    assert.equal(stopped.length, 3);
    for (const text of stopped) assert.match(text, /⚠️ L'AI su internet di questo profilo non funziona ora: in Job Radar, vedi Profilo → AI e voti → «Quale AI usa»\.$/);

    // It works again, then stops for another reason on the same day: told again
    db.setProfileAiProblem('bruno', null);
    await sendWarnings();
    db.setProfileAiProblem('bruno', 'La chiave Anthropic non è valida');
    const again = sent.length;
    await sendWarnings();
    assert.equal(since(again).filter((m) => m.text.includes('La chiave Anthropic non è valida')).length, 1);

    // The month's limit: the technical chat hears of it from aiSpend.ts, the person here
    db.setProfileAiProblem('bruno', null);
    db.setOwnLimit('bruno', 5);
    db.addAiUsage('bruno', 'claude-haiku-5-5', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, 5);
    for (const text of await told()) assert.match(text, /ha raggiunto il limite di spesa del mese/);
    db.clearProfileAi('bruno');
  });
});

describe('the time Job Radar was off', () => {
  it('is told in the technical warnings chat and on each job seeker\'s channel', async () => {
    const now = Date.now();
    db.setSetting('aliveAt', new Date(now - 8 * HOUR).toISOString());
    noteStart(now);
    const before = sent.length;
    await tellOffPeriod();
    assert.deepEqual(chats(before), [OWN_CHANNEL, CHANNEL, INSTALLER].sort());
    for (const m of since(before)) assert.match(m.text, /^⏸️ Job Radar è rimasto spento da /);
  });
});
