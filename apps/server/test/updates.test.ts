import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

// Is there a newer Job Radar? (updates.ts, #58) GitHub is never asked here: each check gets a fake answer, and
// Telegram is a fake bot whose messages are kept below. This copy is version 1.2.3, run from the repository (no
// JOB_RADAR_PACKAGE: updated by following the guide).
process.env.TZ = 'Europe/Rome';
process.env.APP_VERSION = '1.2.3';
delete process.env.JOB_RADAR_PACKAGE;
const db = await import('../src/db.ts');
const { config, VERSION } = await import('../src/config.ts');
const {
  checkForUpdate, checkNow, CHECK_NOW_MS, howText, isNewer, parseVersion, readRelease, tellUpdate, updateProblem, updateStatus, weeklyUpdateLine,
} = await import('../src/updates.ts');
const { currentStatus } = await import('../src/status.ts');
const { sendWeekly } = await import('../src/health.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');

const sent: { chat: string; text: string }[] = [];
/** The fake bot refuses the next message */
let refuseNext = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  assert.match(String(url), /^https:\/\/api\.telegram\.org\/bot[^/]+\/sendMessage$/);
  if (refuseNext) {
    refuseNext = false;
    return new Response(JSON.stringify({ ok: false, error_code: 500, description: 'Internal Server Error' }), { status: 500 });
  }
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

const CHANNEL = '-1001111111111';
const INSTALLER = '123456789';
db.setSetting('secret:telegram.token', '123:fake');
db.setSetting('secret:telegram.chatId', CHANNEL);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-07T08:00:00Z');
const GUIDE = 'https://github.com/m-bonanno/job-radar/blob/main/docs/install.md#updating';

/** GitHub's answer for a release, as its API gives it (only the fields read here, and one more) */
const release = (tag: string, published = '2026-12-05T10:00:00Z') =>
  new Response(JSON.stringify({ tag_name: tag, published_at: published, name: tag, draft: false }), { status: 200 });

/** A fake GitHub: what it answers, and what it was asked */
function github(answer: () => Response | Promise<Response>) {
  const asked: { url: string; init: RequestInit }[] = [];
  const ask = async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return answer();
  };
  return { ask, asked };
}

/** A check that found `tag` at `at` */
const found = (tag: string, at = T0) => checkForUpdate(at, github(() => release(tag)).ask);

// Each test starts from no check at all, with the check on and no technical warnings chat
beforeEach(() => {
  for (const key of ['latest', 'checkedAt', 'next', 'error', 'since', 'told']) db.setSetting(`update:${key}`, '');
  db.setSetting('secret:telegram.warnChatId', '');
  config.updateCheck = true;
});

describe('release numbers', () => {
  it('are read with or without the v, and nothing else is one', () => {
    assert.deepEqual(parseVersion('v0.50.0'), [0, 50, 0]);
    assert.deepEqual(parseVersion('1.10.2'), [1, 10, 2]);
    for (const v of ['dev', 'latest', '1.2', '1.2.3-beta.1', 'v1.2.3.4', '']) assert.equal(parseVersion(v), null, v);
  });

  it('compare as numbers: 0.10.0 is newer than 0.9.9', () => {
    assert.ok(isNewer('0.10.0', '0.9.9'));
    assert.ok(isNewer('v1.0.0', '0.99.99'));
    assert.ok(!isNewer('1.2.3', '1.2.3'));
    assert.ok(!isNewer('1.2.2', '1.2.3'));
    assert.ok(!isNewer('2.0.0', 'dev'), 'a developer\'s build is never behind');
  });

  it('come from a GitHub answer only when it has a release number and a date', () => {
    assert.deepEqual(readRelease({ tag_name: 'v1.3.0', published_at: '2026-12-05T10:00:00Z' }), { version: '1.3.0', publishedAt: '2026-12-05T10:00:00.000Z' });
    for (const body of [null, 'v1.3.0', {}, { tag_name: 'nightly', published_at: '2026-12-05T10:00:00Z' }, { tag_name: 'v1.3.0' },
      { tag_name: 'v1.3.0', published_at: 'ieri' }, { tag_name: 130, published_at: '2026-12-05T10:00:00Z' }]) {
      assert.equal(readRelease(body), null, JSON.stringify(body));
    }
  });
});

describe('the daily check', () => {
  it('asks GitHub\'s latest release with the project\'s User-Agent, and nothing about the person', async () => {
    assert.equal(VERSION, '1.2.3');
    const gh = github(() => release('v1.3.0'));
    await checkForUpdate(T0, gh.ask);
    assert.equal(gh.asked.length, 1);
    const { url, init } = gh.asked[0];
    assert.equal(url, 'https://api.github.com/repos/m-bonanno/job-radar/releases/latest');
    assert.equal(init.method, undefined, 'a plain GET');
    assert.equal(init.body, undefined);
    assert.ok(init.signal instanceof AbortSignal, 'with a time limit');
    const headers = init.headers as Record<string, string>;
    assert.deepEqual(Object.keys(headers).sort(), ['Accept', 'User-Agent', 'X-GitHub-Api-Version']);
    assert.equal(headers['User-Agent'], 'job-radar/1.2.3 (+https://github.com/m-bonanno/job-radar)');
    const status = updateStatus();
    assert.deepEqual(status.latest, {
      version: '1.3.0', publishedAt: '2026-12-05T10:00:00.000Z', url: 'https://github.com/m-bonanno/job-radar/releases/tag/v1.3.0',
    });
    assert.equal(status.newer, true);
    assert.equal(status.devBuild, false);
    assert.equal(status.error, null);
    assert.equal(status.checkedAt, new Date(T0).toISOString());
    assert.equal(status.how, 'guide', 'a copy of the repository run by Node: the guide');
    assert.equal(status.howUrl, GUIDE);
  });

  it('asks once a day', async () => {
    await found('v1.3.0');
    const gh = github(() => release('v1.4.0'));
    await checkForUpdate(T0 + 23 * HOUR, gh.ask);
    assert.equal(gh.asked.length, 0);
    await checkForUpdate(T0 + DAY, gh.ask);
    assert.equal(gh.asked.length, 1);
    assert.equal(updateStatus().latest?.version, '1.4.0');
  });

  it('without an answer: says so in plain words, keeps the last one, and tries again 6 hours later', async () => {
    await found('v1.4.0');
    const start = T0 + DAY;
    const down = github(() => { throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.github.com') }); });
    await checkForUpdate(start, down.ask);
    assert.equal(updateStatus().error, 'GitHub non risponde: controlla la connessione a internet.');
    assert.equal(updateStatus().latest?.version, '1.4.0');
    await checkForUpdate(start + 5 * HOUR, down.ask);
    assert.equal(down.asked.length, 1, 'not again before 6 hours');

    const busy = github(() => new Response('', { status: 503 }));
    await checkForUpdate(start + 6 * HOUR, busy.ask);
    assert.equal(updateStatus().error, 'GitHub ha risposto con l\'errore 503.');

    await checkForUpdate(start + 12 * HOUR, github(() => release('v1.4.1')).ask);
    assert.equal(updateStatus().error, null);
    assert.equal(updateStatus().latest?.version, '1.4.1');
  });

  it('no release to be found, or an answer that isn\'t one: asked again a day later, not sooner', async () => {
    const missing = github(() => new Response('{"message":"Not Found"}', { status: 404 }));
    await checkForUpdate(T0, missing.ask);
    assert.equal(updateStatus().error, 'GitHub non trova il progetto.');
    assert.equal(updateStatus().latest, null);
    await checkForUpdate(T0 + 6 * HOUR, missing.ask);
    assert.equal(missing.asked.length, 1);

    const odd = github(() => new Response('<html>', { status: 200 }));
    await checkForUpdate(T0 + DAY, odd.ask);
    assert.equal(updateStatus().error, 'GitHub ha dato una risposta che non riconosco.');
    await checkForUpdate(T0 + DAY + 6 * HOUR, odd.ask);
    assert.equal(odd.asked.length, 1);
  });

  it('writes the check down with its answer: one cut short is done again, and two never overlap', async () => {
    let answer!: (r: Response) => void;
    const slow = github(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const first = checkForUpdate(T0, slow.ask);
    await checkForUpdate(T0, slow.ask);
    assert.equal(slow.asked.length, 1, 'no second request while one is under way');
    assert.equal(updateStatus().checkedAt, null, 'nothing written before the answer: a stop now leaves the check due');
    answer(release('v1.3.0'));
    await first;
    assert.equal(updateStatus().checkedAt, new Date(T0).toISOString());
    assert.equal(updateStatus().latest?.version, '1.3.0');
  });

  it('asks again when the last check looks in the future (the clock was wrong then)', async () => {
    await found('v1.3.0', T0 + 365 * DAY);
    const gh = github(() => release('v1.3.1'));
    await checkForUpdate(T0 + DAY, gh.ask);
    assert.equal(gh.asked.length, 1);
    assert.equal(updateStatus().latest?.version, '1.3.1');
  });

  it('never asks when UPDATE_CHECK=false, and Stato says it is off', async () => {
    config.updateCheck = false;
    const gh = github(() => release('v9.0.0'));
    await checkForUpdate(T0, gh.ask);
    assert.equal(gh.asked.length, 0);
    assert.equal(updateStatus().enabled, false);
    assert.equal((await currentStatus()).update.enabled, false);
  });
});

describe('«Controlla adesso» (#261)', () => {
  it('asks GitHub at once, even the day after a check, and moves the daily one on', async () => {
    await found('v1.2.3');
    const gh = github(() => release('v1.3.0'));
    assert.equal(await checkNow(T0 + HOUR, gh.ask), undefined);
    assert.equal(gh.asked.length, 1);
    assert.equal(updateStatus().latest?.version, '1.3.0');
    assert.equal(updateStatus().newer, true);
    assert.equal(updateStatus().checkedAt, new Date(T0 + HOUR).toISOString());
    // The daily check counts from this one
    await checkForUpdate(T0 + DAY, gh.ask);
    assert.equal(gh.asked.length, 1);
  });

  it('at most once a minute: a click right after keeps the answer it has', async () => {
    const gh = github(() => release('v1.3.0'));
    await checkNow(T0, gh.ask);
    await checkNow(T0 + CHECK_NOW_MS - 1, gh.ask);
    assert.equal(gh.asked.length, 1);
    await checkNow(T0 + CHECK_NOW_MS, gh.ask);
    assert.equal(gh.asked.length, 2);
  });

  it('says when GitHub doesn\'t answer, as the daily check does', async () => {
    const down = github(() => Promise.reject(new TypeError('fetch failed')));
    assert.equal(await checkNow(T0, down.ask), undefined);
    assert.match(updateStatus().error ?? '', /GitHub non risponde/);
  });

  it('with UPDATE_CHECK=false: never asks, and says it is off', async () => {
    config.updateCheck = false;
    const gh = github(() => release('v9.0.0'));
    assert.match(await checkNow(T0, gh.ask) ?? '', /^Il controllo degli aggiornamenti è spento/);
    assert.equal(gh.asked.length, 0);
  });
});

describe('a copy behind', () => {
  it('is not a problem for a month, then Stato says so (not Telegram: Mondays tell it there)', async () => {
    await found('v1.3.0');
    assert.equal(updateProblem(T0 + 29 * DAY), undefined);
    // Later checks keep the day it started
    await found('v1.3.1', T0 + 10 * DAY);
    const problem = updateProblem(T0 + 31 * DAY);
    assert.equal(problem?.telegram, false);
    assert.equal(problem?.text, 'Job Radar non è aggiornato da più di un mese: c\'è la versione 1.3.1, quella installata è la 1.2.3.');
    assert.deepEqual(problem?.action, { label: 'Come aggiornare', section: 'aggiornamenti' });
  });

  it('starts counting again after an update (another version running)', async () => {
    await found('v1.3.0');
    db.setSetting('update:since', JSON.stringify({ current: '1.2.0', at: new Date(T0 - 90 * DAY).toISOString() }));
    assert.equal(updateProblem(T0), undefined, 'the month counted for 1.2.0, not this version');
    await found('v1.3.1', T0 + 40 * DAY);
    assert.equal(updateProblem(T0 + 41 * DAY), undefined);
    assert.ok(updateProblem(T0 + 71 * DAY));
  });

  it('is never behind once the newest is installed, nor with a damaged date', async () => {
    await found('v1.3.0');
    db.setSetting('update:since', JSON.stringify({ current: '1.2.3', at: 'non una data' }));
    assert.equal(updateProblem(T0 + 200 * DAY), undefined);
    await found('v1.2.3', T0 + DAY);
    assert.equal(updateStatus().newer, false);
    assert.equal(updateProblem(T0 + 200 * DAY), undefined);
    assert.equal(db.getSetting('update:since'), '');
  });
});

describe('telling it on Telegram', () => {
  // Monday 7 December 2026, 10:00 in Rome
  const monday = new Date('2026-12-07T09:00:00Z');

  it('tells the technical warnings chat of a newer version once a week, from Monday at 9 or the first day the computer is on', async () => {
    await found('v1.3.0');
    const before = sent.length;
    await tellUpdate(INSTALLER, new Date('2026-12-07T07:30:00Z'));
    await tellUpdate(INSTALLER, new Date('2026-12-01T01:45:00Z'));
    assert.equal(sent.length, before, 'not before 9, on Monday or later');
    await tellUpdate(INSTALLER, new Date('2026-12-01T09:00:00Z'));
    await tellUpdate(INSTALLER, monday);
    await tellUpdate(INSTALLER, new Date(monday.getTime() + HOUR));
    await tellUpdate(INSTALLER, new Date('2026-12-08T09:00:00Z'));
    assert.deepEqual(sent.slice(before).map((m) => m.chat), [INSTALLER, INSTALLER], 'on the Tuesday, then once from that Monday');
    assert.equal(sent.at(-1)!.text, '🆕 <b>È disponibile Job Radar 1.3.0</b> (quella installata è la 1.2.3).\n'
      + 'Cosa cambia: https://github.com/m-bonanno/job-radar/releases/tag/v1.3.0\n'
      + `Come aggiornare: ${GUIDE}`);
  });

  it('tries again when Telegram refused it', async () => {
    await found('v1.3.0');
    const before = sent.length;
    refuseNext = true;
    await tellUpdate(INSTALLER, monday);
    assert.equal(sent.length, before);
    await tellUpdate(INSTALLER, new Date(monday.getTime() + HOUR));
    assert.equal(sent.length, before + 1);
  });

  it('says nothing without that chat, when this is the newest, or with the check off', async () => {
    await found('v1.3.0');
    const before = sent.length;
    await tellUpdate(undefined, monday);
    config.updateCheck = false;
    await tellUpdate(INSTALLER, monday);
    assert.equal(weeklyUpdateLine(), undefined);
    config.updateCheck = true;
    await found('v1.2.3', T0 + DAY);
    await tellUpdate(INSTALLER, monday);
    assert.equal(weeklyUpdateLine(), undefined);
    assert.equal(sent.length, before);
  });

  it('says how to update each kind of install', () => {
    assert.equal(howText('script'), 'Per aggiornare, dal terminale nella cartella di Job Radar: ./scripts/update.sh');
    assert.equal(howText('download'), 'La nuova versione si scarica da https://github.com/m-bonanno/job-radar/releases');
    assert.equal(howText('guide'), `Come aggiornare: ${GUIDE}`);
  });

  it('without a technical warnings chat, puts one line in the weekly summary instead; with one, never there', async () => {
    const p = validateProfile({
      id: 'anna', name: 'Alex', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
      tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
      exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 75 },
    }, 'anna');
    if (typeof p === 'string') throw new Error(p);
    saveProfile(p);
    await found('v1.3.0');
    const LINE = '🆕 È disponibile Job Radar 1.3.0: la pagina Stato dice a chi gestisce Job Radar come aggiornarlo.';

    const before = sent.length;
    await sendWeekly(monday);
    const weekly = sent.slice(before);
    assert.deepEqual(weekly.map((m) => m.chat), [CHANNEL]);
    assert.ok(weekly[0].text.endsWith(`\n${LINE}`), weekly[0].text);

    db.setSetting(db.profileKey('weekly', 'anna'), '');
    db.setSetting('secret:telegram.warnChatId', INSTALLER);
    const told = sent.length;
    await sendWeekly(monday);
    assert.deepEqual(sent.slice(told).map((m) => m.chat), [CHANNEL]);
    assert.ok(!sent.at(-1)!.text.includes('🆕'), 'the channel with the postings hears nothing of it');
  });
});

describe('Stato', () => {
  it('offers «Aggiorna ora» only to the desktop app', async () => {
    const { buildApp } = await import('../src/app.ts');
    const app = await buildApp();
    const res = await app.inject({ method: 'POST', url: '/api/update/install', remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });
    await app.close();
    assert.equal(res.statusCode, 409);
    assert.match(res.json<{ error: string }>().error, /^Questa copia di Job Radar non si aggiorna da sola/);
    assert.equal(updateStatus().install, null);
  });

  it('carries the update, and the problem after a month', async () => {
    await found('v1.3.0', Date.now() - 40 * DAY);
    const status = await currentStatus();
    assert.equal(status.update.newer, true);
    assert.equal(status.update.howUrl, GUIDE);
    assert.ok(status.problems.some((p) => p.text.startsWith('Job Radar non è aggiornato da più di un mese')), status.problems.map((p) => p.text).join('\n'));
  });
});
