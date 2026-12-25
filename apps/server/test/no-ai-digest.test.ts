import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

// The daily summary of a profile with no AI at all (#225). The database and the profiles are on setup.ts's scratch
// folders, whose models folder is empty: aiSetup() says the AI is still to install. Telegram is set up with a fake
// bot and fetch replaced below (the AI on this computer doesn't answer): nothing is ever sent.
process.env.TZ = 'Europe/Rome';
const db = await import('../src/db.ts');
const { notifyKey, runSchedules, sendDigest } = await import('../src/bot.ts');
const { config } = await import('../src/config.ts');
const { sendQuietDay } = await import('../src/health.ts');
const { getProfile, saveProfile, validateProfile } = await import('../src/profiles.ts');
const { buildApp } = await import('../src/app.ts');
type Profile = import('../src/types.ts').Profile;

const sent: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  if (!String(url).startsWith('https://api.telegram.org/bot')) throw new TypeError('fetch failed');
  sent.push((JSON.parse(String(init?.body)) as { text: string }).text);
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
const now = new Date();
now.setHours(10, 0, 0, 0); // after the summary's hour (9)
const ago = (hours: number) => new Date(now.getTime() - hours * HOUR).toISOString();

function profile(id: string, notify: Record<string, unknown>, home?: Profile['home']): Profile {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 30, allowedPlaces: [], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 75, ...notify }, home,
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
  db.setSetting(notifyKey(id), ago(24 * 7)); // alerts on for a week
  return p;
}

/** A posting found `hours` ago that passed the profile's rules (still waiting for a score), `km` from home */
function posting(profileId: string, n: number, hours: number, km?: number): string {
  const job = db.upsertJob({
    source: 'freehire', sourceId: `${profileId}-${n}`, title: `Impiegato/a ${profileId} ${n}`, company: `Ditta ${profileId} ${n}`,
    location: 'Pavia', url: `https://example.com/${profileId}/${n}`,
  }).row;
  db.createMatch(job.id, profileId, 'segretario', null);
  db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(ago(hours), job.id);
  if (km !== undefined) db.setDistance(job.id, profileId, km, false);
  return job.id;
}

const notified = (jobId: string, profileId: string) => db.getMatch(jobId, profileId)?.notifiedAt != null;
const order = (text: string, profileId: string) => [...text.matchAll(new RegExp(`Impiegato/a ${profileId} (\\d+)`, 'g'))].map((m) => Number(m[1]));

describe('the daily summary without an AI', () => {
  it('lists the postings of the last day that passed the rules, the nearest first, and marks them sent', async () => {
    const p = profile('near', { digestHour: 9 }, { address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04 });
    const far = posting('near', 1, 2, 12);
    const close = posting('near', 2, 3, 3);
    const unknown = posting('near', 3, 5);
    const filtered = posting('near', 4, 1, 1);
    db.db.prepare(`UPDATE matches SET status = 'filtered' WHERE job_id = ?`).run(filtered);
    const hidden = posting('near', 5, 1, 1);
    db.setUserState(hidden, 'near', 'hidden');
    const old = posting('near', 6, 30, 1);
    const told = posting('near', 7, 1, 1);
    db.markNotified(told, 'near', 1);
    const before = sent.length;

    assert.equal(await sendDigest(p, now), true);
    assert.equal(sent.length, before + 1, 'one message');
    const text = sent.at(-1)!;
    assert.match(text, /^📬 <b>3 annunci nuovi<\/b>\nSenza AI non hanno un punteggio/);
    assert.deepEqual(order(text, 'near'), [2, 1, 3], 'nearest first, those without a distance last');
    assert.match(text, /📍 circa 3 km in linea d'aria/);
    assert.doesNotMatch(text, /🎯/);
    for (const id of [far, close, unknown]) assert.ok(notified(id, 'near'));
    for (const id of [filtered, hidden, old]) assert.ok(!notified(id, 'near'));

    assert.equal(await sendDigest(p, new Date(now.getTime() + HOUR)), false, 'once a day');
    assert.equal(sent.length, before + 1);
  });

  it('lists eight at most, the newest first without a home, and leaves the others to see in Job Radar', async () => {
    const p = profile('newest', { digestHour: 9, brief: true });
    const ids = Array.from({ length: 10 }, (_, i) => posting('newest', i + 1, i + 1, 5));
    const before = sent.length;
    await sendDigest(p, now);
    const text = sent.at(-1)!;
    assert.equal(sent.length, before + 1);
    assert.match(text, /^📬 <b>10 annunci nuovi<\/b>: ecco i più recenti\n/);
    assert.deepEqual(order(text, 'newest'), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.match(text, /…e altri 2 in Job Radar\./);
    assert.doesNotMatch(text, /📍|km/, 'no distance in brief messages');
    assert.deepEqual(ids.map((id) => notified(id, 'newest')), [true, true, true, true, true, true, true, true, false, false]);
  });

  it('goes out the morning after when the computer was off at its hour, once, then at its hour again', async () => {
    const p = profile('evening', { digestHour: 20 });
    const missed = posting('evening', 1, 20);
    assert.equal(await sendDigest(p, now), true);
    assert.ok(notified(missed, 'evening'));
    const before = sent.length;
    await sendDigest(p, new Date(now.getTime() + HOUR));
    assert.equal(sent.length, before, 'once');
    await sendDigest(p, new Date(now.getTime() + 10 * HOUR));
    assert.equal(sent.length, before + 1, "today's, at 20:00");
    await sendDigest({ ...p, notify: { ...p.notify, digestHour: 21 } }, new Date(now.getTime() + 10 * HOUR));
    assert.equal(sent.length, before + 1, "not yesterday's again when the hour is moved on");
    db.setSetting(db.profileKey('digestSentOn', 'evening'), '2099-01-01');
    await sendDigest(p, new Date(now.getTime() + 10 * HOUR));
    assert.equal(sent.length, before + 2, 'also after a day when the clock was wrong');
  });

  it('missed for days, it goes back to the last one, and says nothing when there is nothing', async () => {
    const p = profile('mornings', { digestHour: 20 });
    const [told, missed] = [posting('mornings', 1, 90), posting('mornings', 2, 50)];
    const lastOne = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(now.getTime() - 72 * HOUR));
    db.setSetting(db.profileKey('digestSentOn', 'mornings'), lastOne);
    await sendDigest(p, now);
    assert.deepEqual([told, missed].map((id) => notified(id, 'mornings')), [false, true]);
    db.setSetting(db.profileKey('digestSentOn', 'mornings'), lastOne);
    const before = sent.length;
    await sendDigest(p, now);
    assert.equal(sent.length, before, '«Oggi nessun annuncio nuovo» is for the day itself');
  });

  it('is not made up for a day the alerts were still off', async () => {
    const p = profile('new', { digestHour: 20 });
    db.setSetting(notifyKey('new'), ago(1));
    const before = sent.length;
    await sendDigest(p, now);
    assert.equal(sent.length, before);
  });

  it('chosen in Profilo in the morning for the evening, starts that evening', async () => {
    const p = profile('chosen', {});
    const app = await buildApp();
    const payload = { ...p, notify: { ...p.notify, digestHour: 20 } };
    const saved = await app.inject({ method: 'PUT', url: '/api/profiles/chosen', headers: { host: '127.0.0.1:4317' }, payload });
    await app.close();
    assert.equal(saved.statusCode, 200);
    const waiting = posting('chosen', 1, 2);
    await sendDigest(getProfile('chosen')!, now);
    assert.ok(!notified(waiting, 'chosen'), "yesterday's wasn't missed");
    await sendDigest(getProfile('chosen')!, new Date(now.getTime() + 10 * HOUR));
    assert.ok(notified(waiting, 'chosen'));
  });

  it('tells a day with nothing new by the rules, not by a score', async () => {
    const p = profile('quiet', { digestHour: 9 });
    await sendDigest(p, now);
    assert.match(sent.at(-1)!, /^<b>Alex<\/b> · 📭 Oggi nessun annuncio nuovo che rispetti le regole del profilo\. Il radar funziona/);
  });

  it('with an AI installed (even one that is down), waits for the scores as before', async () => {
    const p = profile('withai', { digestHour: 9 });
    const waiting = posting('withai', 1, 2, 3);
    config.llm.model = 'own-server'; // a server of one's own: set up, so never «no AI»
    try {
      await sendDigest(p, now);
      assert.match(sent.at(-1)!, /^<b>Alex<\/b> · 📭 Oggi nessun annuncio nuovo con punteggio da 75 in su/);
      assert.ok(!notified(waiting, 'withai'));
    } finally {
      config.llm.model = 'local';
    }
  });

  it('sends nothing without the summary: no message per posting, no quiet evening', async () => {
    const p = profile('instant', {});
    const waiting = posting('instant', 1, 2, 3);
    const before = sent.length;
    assert.equal(await sendDigest(p, now), false);
    const evening = new Date(now);
    evening.setHours(21, 0, 0, 0);
    await sendQuietDay(evening);
    assert.equal(sent.length, before, 'the profiles above have a summary; this one, without an AI, hears nothing');
    assert.ok(!notified(waiting, 'instant'));
  });
});

describe('a full disk', () => {
  it('holds the summary back until it can be marked as sent, instead of sending it at every round', async (t) => {
    db.db.exec('DELETE FROM profiles');
    profile('full', { digestHour: 0 });
    posting('full', 1, 0);
    const before = sent.length;
    db.db.exec('PRAGMA query_only = ON'); // as on a full disk: it reads, it can't write
    t.after(() => db.db.exec('PRAGMA query_only = OFF'));
    await runSchedules();
    await runSchedules();
    assert.equal(sent.length, before);
    db.db.exec('PRAGMA query_only = OFF');
    await runSchedules();
    await runSchedules();
    assert.equal(sent.length, before + 1);
    assert.match(sent.at(-1)!, /Impiegato\/a full 1/);
  });
});
