import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { Match, Taste } from '../../../shared/types.ts';

// «Ti piace?» from Telegram: the stars under an alert, the same rating as on the page, and «Quanto il radar ti
// capisce». Telegram is a fake here: fetch is replaced and nothing is sent; any other address is refused (the AI
// is never asked: too few ratings to learn from). Invented profiles and postings only.
const sent: { method: string; body: Record<string, unknown> }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const m = /^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/.exec(String(url));
  if (!m) throw new Error(`no network in tests: ${String(url)}`);
  sent.push({ method: m[1]!, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
  return new Response(JSON.stringify({ ok: true, result: true }), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const db = await import('../src/db.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { onButton } = await import('../src/bot.ts');
const { buttonRef } = await import('../src/refs.ts');
const { buildApp } = await import('../src/app.ts');
db.setSetting('secret:telegram.token', '123:fake');
db.setSetting('secret:telegram.chatId', '-100123');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'GET' | 'PUT' | 'PATCH', url: string, body?: object) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body && { payload: body }),
});

function profile(id: string) {
  const p = validateProfile({
    id, name: 'Alex Prova', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 60 },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
  return p;
}

let message = 100;
/** A scored posting (its score `score`), sent to the channel with its own buttons */
function alert(profileId: string, id: string, score = 70) {
  const { row } = db.upsertJob({
    source: 'freehire', sourceId: id, title: `Segretario/a ${id}`, company: `Studio ${id}`, location: 'Rho (MI)', url: `https://example.com/${id}`,
  });
  db.createMatch(row.id, profileId, 'segretario', null);
  db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, fit_score = ?, trust = 70 WHERE job_id = ? AND profile_id = ?`)
    .run(score, score, row.id, profileId);
  db.markNotified(row.id, profileId, ++message, true);
  return { jobId: row.id, messageId: message };
}

/** Press a button under a message of the channel */
async function press(action: string, a: { jobId: string; messageId: number }, profileId: string, chatId = -100123) {
  sent.length = 0;
  await onButton({ id: 'q', data: `jr:${action}:${buttonRef(a.jobId, profileId)}`, message: { message_id: a.messageId, chat: { id: chatId } } });
  return {
    answer: sent.find((s) => s.method === 'answerCallbackQuery')?.body.text as string | undefined,
    stars: starsShown(),
  };
}

/** The stars on the buttons Telegram was last asked to show, without their numbers, e.g. '⭐⭐⭐☆☆' */
function starsShown(): string | undefined {
  const edit = sent.findLast((s) => s.method === 'editMessageReplyMarkup');
  const rows = (edit?.body.reply_markup as { inline_keyboard: { text: string }[][] } | undefined)?.inline_keyboard;
  return rows?.at(-1)!.map((b) => b.text.replace(/\d/g, '')).join('');
}

async function waitFor(done: () => boolean, ms = 2000) {
  for (let t = 0; t < ms && !done(); t += 10) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), 'waited too long');
}

describe('stars under a Telegram alert', () => {
  const p = profile('tr1111');

  it('rate the posting as on the page, with what it was, and show on its buttons', async () => {
    const a = alert(p.id, 'tg-1', 78);
    const { answer, stars } = await press('4', a, p.id);
    assert.equal(answer, 'Voto salvato: 4 stelle su 5 («Mi piace»). Il perché puoi aggiungerlo in Job Radar.');
    assert.equal(stars, '⭐⭐⭐⭐☆');
    assert.equal(db.getMatch(a.jobId, p.id)?.rating?.stars, 4);
    const row = db.db.prepare('SELECT score, hidden FROM ratings WHERE job_id = ?').get(a.jobId) as Record<string, unknown>;
    assert.deepEqual({ ...row }, { score: 78, hidden: 0 });
  });

  it('keep the chips that still fit and the note; the stars already given take the rating back', async () => {
    const a = alert(p.id, 'tg-2');
    await call('PUT', `/api/matches/${p.id}/${a.jobId}/rating`, { stars: 2, reasons: ['far', 'hours'], note: 'orari strani' });
    await press('5', a, p.id);
    const rating = db.getMatch(a.jobId, p.id)?.rating;
    assert.equal(rating?.stars, 5);
    assert.deepEqual(rating?.reasons, ['hours']);
    assert.equal(rating?.note, 'orari strani');
    const { answer, stars } = await press('5', a, p.id);
    assert.equal(answer, 'Voto tolto');
    assert.equal(stars, '☆☆☆☆☆');
    assert.equal(db.getMatch(a.jobId, p.id)?.rating, null);
  });

  it('show a posting marked as expired on the page, send nothing new, and put it back', async () => {
    const a = alert(p.id, 'tg-expired');
    await call('PUT', `/api/matches/${p.id}/${a.jobId}/rating`, { stars: 4 });
    sent.length = 0;
    const r = await call('PATCH', `/api/matches/${p.id}/${a.jobId}`, { userState: 'expired' });
    assert.equal(r.statusCode, 200, r.body);
    const firstButton = () => {
      const edit = sent.findLast((s) => s.method === 'editMessageReplyMarkup');
      return (edit?.body.reply_markup as { inline_keyboard: { text: string }[][] } | undefined)?.inline_keyboard[0]?.[0]?.text;
    };
    await waitFor(() => firstButton() === '⌛ Scaduto (ripristina)');
    assert.equal(starsShown(), '⭐⭐⭐⭐☆');
    assert.ok(!sent.some((s) => s.method === 'sendMessage'));
    const { answer } = await press('n', a, p.id);
    assert.equal(answer, 'Rimesso tra gli annunci da vedere');
    assert.equal(db.getMatch(a.jobId, p.id)?.userState, 'new');
    assert.equal(db.getMatch(a.jobId, p.id)?.rating?.stars, 4);
  });

  it('follow a rating given on the page', async () => {
    const a = alert(p.id, 'tg-3');
    sent.length = 0;
    const r = await call('PUT', `/api/matches/${p.id}/${a.jobId}/rating`, { stars: 3 });
    assert.equal(r.json<Match>().rating?.stars, 3);
    await waitFor(() => starsShown() === '⭐⭐⭐☆☆');
  });

  it('do nothing for a chat that isn\'t ours or a posting that is gone', async () => {
    const a = alert(p.id, 'tg-4');
    assert.equal((await press('4', a, p.id, -100999)).answer, 'Pulsante non riconosciuto');
    sent.length = 0;
    await onButton({ id: 'q', data: `jr:4:${buttonRef(a.jobId, p.id)!.replace(/:.*/, ':000000')}`, message: { message_id: a.messageId, chat: { id: -100123 } } });
    assert.equal(sent[0]?.body.text, 'Questo annuncio non è più in Job Radar');
    assert.equal(db.getMatch(a.jobId, p.id)?.rating, null);
  });
});

describe('«Quanto il radar ti capisce»', () => {
  const p = profile('tr2222');

  /** Ratings oldest first: [stars, score] each, given a minute apart, on new postings named after `batch` */
  function rate(batch: string, list: [number, number][]) {
    const start = Date.parse('2026-12-01T10:00:00Z');
    list.forEach(([stars, score], i) => {
      const a = alert(p.id, `${batch}-${i}`, score);
      db.saveRating(db.getMatch(a.jobId, p.id)!, { stars, reasons: [], note: '' });
      db.db.prepare('UPDATE ratings SET rated_at = ? WHERE job_id = ?').run(new Date(start + i * 60_000).toISOString(), a.jobId);
    });
  }
  const agreement = async () => (await call('GET', `/api/profiles/${p.id}/taste`)).json<Taste>().agreement;

  it('counts the star ratings whose posting had the score the stars ask for', async () => {
    // 4-5 stars and «Molto adatto», 3 and «Adatto», 1-2 and «Poco adatto» agree; the rest doesn't
    rate('a', [[5, 80], [4, 75], [3, 60], [2, 30], [1, 49], [5, 60], [1, 80], [3, 75]]);
    assert.deepEqual(await agreement(), { rated: 8, agree: 5, before: null });
  });

  it('leaves out a posting hidden without stars', async () => {
    const a = alert(p.id, 'ag-hidden', 90);
    db.setUserState(a.jobId, p.id, 'hidden');
    db.syncHiddenRating(db.getMatch(a.jobId, p.id)!);
    assert.equal((await agreement()).rated, 8);
  });

  it('compares the newest 30 with the ones before them', async () => {
    // 12 that disagree (5 stars, «Poco adatto»), then the newest 30 that agree
    db.db.prepare('DELETE FROM ratings WHERE profile_id = ?').run(p.id);
    rate('b', [
      ...Array.from({ length: 12 }, (): [number, number] => [5, 40]),
      ...Array.from({ length: 30 }, (): [number, number] => [5, 90]),
    ]);
    assert.deepEqual(await agreement(), { rated: 30, agree: 30, before: { rated: 12, agree: 0 } });
  });
});
