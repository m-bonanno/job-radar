import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

// Alerts in a private chat with the bot, linked by a one-time link. Telegram is a fake here: fetch is replaced
// and nothing is sent. Invented profiles only.
const db = await import('../src/db.ts');
const { saveProfile, validateProfile, getProfile } = await import('../src/profiles.ts');
const { commandReply, linkPending, newLink, LINK_MINUTES } = await import('../src/telegramLink.ts');
const { onCommand } = await import('../src/bot.ts');
const { buildApp } = await import('../src/app.ts');

const sent: { method: string; body: Record<string, unknown> }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const m = /^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/.exec(String(url));
  assert.ok(m, `only Telegram is called: ${String(url)}`);
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
  sent.push({ method: m[1]!, body });
  const result = m[1] === 'getMe' ? { username: 'prova_radar_bot' } : { message_id: sent.length };
  return new Response(JSON.stringify({ ok: true, result }), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
db.setSetting('secret:telegram.token', '123:fake');
db.setSetting('secret:telegram.chatId', '-100123');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

function profile(id: string, name: string, notify: Record<string, unknown> = {}) {
  const p = validateProfile({
    id, name, location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75, ...notify },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
  return p;
}
const codeOf = (url: string) => new URL(url).searchParams.get('start')!;
const NOW = Date.parse('2026-12-03T10:00:00Z');

describe('a link to a private chat with the bot', () => {
  it('is made by Profilo with the bot\'s name, lasts an hour, and only its hash is kept', async () => {
    const p = profile('aaa111', 'Alex Prova');
    const reply = await app.inject({ method: 'POST', url: `/api/profiles/${p.id}/telegram-link`, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });
    assert.equal(reply.statusCode, 200);
    const { url, expiresAt } = reply.json<{ url: string; expiresAt: string }>();
    assert.match(url, /^https:\/\/t\.me\/prova_radar_bot\?start=[A-Za-z0-9_-]{22}$/);
    assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - LINK_MINUTES * 60_000) < 5000);
    const stored = db.getSetting(`telegramLink:${p.id}`)!;
    assert.ok(!stored.includes(codeOf(url)));
    assert.ok(linkPending());
  });

  it('links the chat that sends /start with it, once, and turns the alerts on from now', async () => {
    const p = profile('bbb222', 'Sam Prova');
    const { url } = await newLink(p, NOW);
    const done = commandReply(`/start ${codeOf(url)}`, '555001', NOW + 60_000)!;
    assert.match(done.html, /Collegato a Job Radar.*<b>Sam Prova<\/b>/s);
    assert.match(done.html, /Ti piace\? Tocca le stelle/);
    const linked = getProfile(p.id)!;
    assert.equal(linked.notify.chatId, '555001');
    assert.equal(linked.notify.telegram, true);
    assert.equal(db.getSetting(`notifyEnabledAt:${p.id}`), new Date(NOW + 60_000).toISOString());
    // Used: a second tap does nothing
    assert.match(commandReply(`/start ${codeOf(url)}`, '555002', NOW + 120_000)!.html, /non vale più/);
    assert.equal(getProfile(p.id)!.notify.chatId, '555001');
  });

  it('tells a profile with no AI at all that only the daily summary brings postings (#225)', async () => {
    const p = profile('ddd444', 'Kim Prova');
    const { url } = await newLink(p, NOW);
    const done = commandReply(`/start ${codeOf(url)}`, '555004', NOW + 60_000, 'no-model')!;
    assert.match(done.html, /^✅ Collegato a Job Radar: senza AI gli annunci di <b>Kim Prova<\/b> arrivano solo nel riepilogo del giorno/);
    assert.doesNotMatch(done.html, /punteggio|stelle/);
  });

  it('does not work after an hour, nor with a made-up code', async () => {
    const p = profile('ccc333', 'Robin Prova');
    const { url } = await newLink(p, NOW);
    assert.match(commandReply(`/start ${codeOf(url)}`, '555003', NOW + (LINK_MINUTES + 1) * 60_000)!.html, /non vale più/);
    assert.match(commandReply('/start AAAAAAAAAAAAAAAAAAAAAA', '555003', NOW)!.html, /non vale più/);
    assert.match(commandReply('/start', '555003', NOW)!.html, /Collega Telegram/);
    assert.equal(getProfile(p.id)!.notify.chatId, undefined);
  });

  it('moves a chat from the profile that had it, and /stop stops it', async () => {
    const before = profile('ddd444', 'Kim Prova', { telegram: true, chatId: '555004' });
    const p = profile('eee555', 'Lee Prova');
    const { url } = await newLink(p, NOW);
    const done = commandReply(`/start ${codeOf(url)}`, '555004', NOW)!;
    assert.match(done.html, /non riceve più gli annunci di <b>Kim Prova<\/b>/);
    assert.deepEqual({ telegram: getProfile(before.id)!.notify.telegram, chatId: getProfile(before.id)!.notify.chatId }, { telegram: false, chatId: undefined });
    const stop = commandReply('/stop', '555004', NOW)!;
    assert.match(stop.html, /Avvisi fermati.*<b>Lee Prova<\/b>/s);
    assert.equal(getProfile(p.id)!.notify.telegram, false);
    assert.equal(getProfile(p.id)!.notify.chatId, undefined);
    assert.match(commandReply('/stop', '555004', NOW)!.html, /non riceve avvisi/);
  });

  it('answers only /start and /stop: any other message is ignored', async () => {
    assert.equal(commandReply('ciao, sono io', '555005', NOW), undefined);
    sent.length = 0;
    await onCommand(555005, 'il mio numero è 333 1234567', NOW);
    assert.equal(sent.length, 0);
    await onCommand(555005, '/stop', NOW);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.method, 'sendMessage');
    assert.equal(sent[0]!.body.chat_id, '555005');
  });
});
