import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import type { AppSettings } from '../../../shared/types.ts';

// Impostazioni (#248): every source switched on and off alike (off keeps the key, a key in .env can be switched off
// too), a key's line tells how the first search after it went, and a bot token is asked of Telegram before it is
// saved. Telegram is a fake here: fetch is replaced, nothing leaves. No search starts: there is no profile.
process.env.PORT = '4317';
process.env.JOOBLE_API_KEY = 'chiave-di-prova-dal-file-env-0001';
const realFetch = globalThis.fetch;
/** What the fake Telegram answers to getMe: a bot, a refusal, or no answer at all */
let telegram: 'ok' | 'refused' | 'down' = 'ok';
const asked: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  const u = String(url);
  asked.push(u);
  assert.match(u, /^https:\/\/api\.telegram\.org\/bot[^/]+\/getMe$/, `only Telegram's getMe is asked: ${u}`);
  if (telegram === 'down') throw new TypeError('fetch failed');
  const body = telegram === 'ok'
    ? { ok: true, result: { username: 'radar_prova_bot' } }
    : { ok: false, error_code: 401, description: 'Unauthorized' };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const db = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { jooble } = await import('../src/sources/jooble.ts');
const { sourceHealth } = await import('../src/health.ts');
const { telegramToken } = await import('../src/settings.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'GET' | 'PUT', body?: object) => app.inject({
  method, url: '/api/settings', remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body && { payload: body }),
});
const settings = async (body?: object) => {
  const r = await call(body ? 'PUT' : 'GET', body);
  assert.equal(r.statusCode, 200, r.body);
  return r.json<AppSettings>();
};
const at = { running: false, nextRunAt: null };
const TOKEN = '123456789:AAEabcdefghijklmnopqrstuvwxyz0123456';

describe('a source that needs a key, switched on and off', () => {
  it('works with a key from the .env file by itself, and can be switched off keeping it', async () => {
    let s = await settings();
    assert.deepEqual([s.jooble.source, s.jooble.enabled], ['env', true]);
    assert.equal(jooble.enabled(), true);
    s = await settings({ joobleEnabled: false });
    assert.deepEqual([s.jooble.source, s.jooble.enabled], ['env', false]);
    assert.equal(jooble.enabled(), false);
    // Off with its key: off like the sources without a key, not «Manca la chiave»
    assert.deepEqual(sourceHealth(jooble, undefined, at), { state: 'off', label: 'Spenta', note: null });
    s = await settings({ joobleEnabled: true });
    assert.equal(jooble.enabled(), true);
  });

  it('keeps a key set in the app while off, and a first key turns the source on', async () => {
    await settings({ joobleEnabled: false });
    let s = await settings({ joobleKey: 'chiave-salvata-in-job-radar-0002' });
    // There was a key already (in .env): saving another doesn't switch it back on. The app's is in use, and the
    // .env one is still there behind it ('both')
    assert.deepEqual([s.jooble.source, s.jooble.enabled], ['both', false]);
    s = await settings({ joobleEnabled: true });
    assert.deepEqual([s.jooble.source, s.jooble.enabled], ['both', true]);
    // Adzuna had none: switched off, then its first keys switch it on
    await settings({ adzunaEnabled: false });
    s = await settings({ adzunaAppId: 'abc123', adzunaAppKey: 'chiaveadzuna0001' });
    assert.deepEqual([s.adzuna.appId, s.adzuna.appKey, s.adzuna.enabled], ['app', 'app', true]);
    s = await settings({ adzunaEnabled: false });
    assert.deepEqual([s.adzuna.appId, s.adzuna.enabled], ['app', false], 'off keeps the keys');
  });

  it('goes back to the .env key when the app\'s is taken away, never to none', async () => {
    let s = await settings({ joobleKey: 'chiave-salvata-in-job-radar-0004' });
    assert.equal(s.jooble.source, 'both');
    s = await settings({ joobleKey: '' });
    assert.deepEqual([s.jooble.source, s.jooble.enabled], ['env', true]);
    assert.equal(jooble.enabled(), true, 'still searching, with the .env key');
  });

  it('says how the first search after a new key went, not one before it', async () => {
    db.recordSourceRun('jooble', { found: 0, fresh: 0, ok: false, error: 'segretario: HTTP 403 from it.jooble.org' });
    await new Promise((r) => setTimeout(r, 5));
    let s = await settings({ joobleKey: 'chiave-nuova-di-prova-0003' });
    assert.equal(s.jooble.lastSearch, null, 'the search before the new key is not about it');
    await new Promise((r) => setTimeout(r, 5));
    db.recordSourceRun('jooble', { found: 0, fresh: 0, ok: false, error: 'segretario: HTTP 403 from it.jooble.org' });
    s = await settings();
    assert.equal(s.jooble.lastSearch?.ok, false);
    assert.equal(s.jooble.lastSearch?.keyRefused, true);
    await new Promise((r) => setTimeout(r, 5));
    db.recordSourceRun('jooble', { found: 4, fresh: 4, ok: true });
    s = await settings();
    assert.deepEqual([s.jooble.lastSearch?.ok, s.jooble.lastSearch?.keyRefused], [true, false]);
  });

  it('starts no search to try a key (no profile, and no request but Telegram\'s)', () => {
    assert.ok(asked.every((u) => new URL(u).hostname === 'api.telegram.org'));
  });
});

describe('the bot token, asked of Telegram on saving', () => {
  beforeEach(() => {
    telegram = 'ok';
  });

  it('is not saved when Telegram turns it down, with a plain sentence and its answer apart', async () => {
    telegram = 'refused';
    const r = await call('PUT', { telegramToken: TOKEN });
    assert.equal(r.statusCode, 400);
    const { error, detail } = r.json<{ error: string; detail?: string }>();
    assert.equal(error, 'Telegram non riconosce questo token: copialo di nuovo da @BotFather, intero.');
    assert.equal(detail, 'Unauthorized');
    assert.equal(telegramToken(), undefined);
  });

  it('is saved with the bot\'s name when Telegram knows it', async () => {
    const s = await settings({ telegramToken: TOKEN });
    assert.deepEqual([s.telegram.token, s.telegram.bot, s.telegram.botRefused], ['app', 'radar_prova_bot', false]);
    assert.ok(asked.at(-1)!.includes(`/bot${TOKEN}/getMe`), 'the token typed is the one asked about');
  });

  it('is saved when Telegram doesn\'t answer, without a name until the next check', async () => {
    telegram = 'down';
    const other = '987654321:AAEzyxwvutsrqponmlkjihgfedcba9876543';
    const s = await settings({ telegramToken: other });
    assert.deepEqual([s.telegram.token, s.telegram.bot, s.telegram.botRefused], ['app', null, false]);
    assert.equal(telegramToken(), other);
  });

  it('turned down to replace the one in use leaves that bot\'s name as it was', async () => {
    assert.equal((await settings({ telegramToken: TOKEN })).telegram.bot, 'radar_prova_bot');
    telegram = 'refused';
    const r = await call('PUT', { telegramToken: '987654321:AAEzyxwvutsrqponmlkjihgfedcba9876543' });
    assert.equal(r.statusCode, 400);
    const s = await settings();
    assert.deepEqual([telegramToken(), s.telegram.bot, s.telegram.botRefused], [TOKEN, 'radar_prova_bot', false]);
  });

  it('is removed without asking Telegram', async () => {
    const before = asked.length;
    const s = await settings({ telegramToken: '' });
    assert.equal(s.telegram.token, null);
    assert.equal(asked.length, before);
  });

  it('offers to link a chat only while a profile has nowhere for its alerts', async () => {
    // No profile at all: nothing to link
    assert.equal((await settings()).telegram.toLink, false);
    const p = validateProfile({
      id: 'prova', name: 'Alex Prova',
      location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
      tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
      exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    }, 'prova');
    if (typeof p === 'string') throw new Error(p);
    saveProfile(p);
    assert.equal((await settings()).telegram.toLink, true);
    // Its own chat, or a channel for everyone: nothing left to link
    saveProfile({ ...p, notify: { ...p.notify, telegram: true, chatId: '123456789' } });
    assert.equal((await settings()).telegram.toLink, false);
    saveProfile(p);
    assert.equal((await settings({ telegramChatId: '-1001234567890' })).telegram.toLink, false);
  });
});
