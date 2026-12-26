import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

// The web's api.ts against the real routes: every call goes by its key in shared/api.ts, so its method, path,
// query string and body must reach the route that key names (the typecheck checks the shapes, this the
// addresses). fetch() is answered by the app through inject(); nothing else is reachable.
process.env.PORT = '4317';
const { buildApp } = await import('../src/app.ts');
const { createMatch, upsertJob } = await import('../src/db.ts');
const { DEFAULT_FOLLOW_UP_DAYS, SNOOZE_DAYS } = await import('../../../shared/rules.ts');

const app = await buildApp();
await app.ready();

/** The calls the web made, as "METHOD /path?query" */
const sent: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  const path = String(url);
  if (!path.startsWith('/api/')) throw new Error(`no network in tests: ${path}`);
  sent.push(`${init?.method} ${path}`);
  const r = await app.inject({
    method: init?.method as 'GET', url: path, remoteAddress: '127.0.0.1',
    headers: { host: '127.0.0.1:4317', ...Object.fromEntries(new Headers(init?.headers)) },
    ...(init?.body !== undefined && { payload: String(init.body) }),
  });
  return new Response(r.body, { status: r.statusCode });
}) as typeof fetch;
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const { api } = await import('../../web/src/api.ts');

describe("the web's API calls", () => {
  it('create, list and save a profile, and turn a refusal into its message', async () => {
    await assert.rejects(api.createProfile({ name: 'Alex Prova', town: 'Rho', queries: [] }), /almeno un lavoro/);
    const profile = await api.createProfile({ name: 'Alex Prova', town: 'Rho', queries: ['segretario'] });
    assert.deepEqual((await api.profiles()).map((p) => p.id), [profile.id]);
    const saved = await api.saveProfile(profile);
    assert.equal(saved.id, profile.id);
    assert.equal(saved.searchStarted, false);
    assert.equal(sent.at(-1), `PUT /api/profiles/${profile.id}`);
  });

  it('reach a job by its ids, with its list, archive page, state, application, letter and itinerary', async () => {
    const [profile] = await api.profiles();
    const id = upsertJob({
      source: 'freehire', sourceId: 'a', title: 'Segretario/a', company: 'Studio A', location: 'Rho - MI', url: 'https://example.com/a',
    }).row.id;
    createMatch(id, profile!.id, 'segretario', null);

    const { matches: [m], seenPlaces } = await api.matches(profile!.id);
    assert.equal(m?.jobId, 'freehire:a');
    assert.deepEqual(seenPlaces, ['Rho'], 'as it is kept once accepted');
    assert.equal((await api.match(profile!.id, m!.jobId)).jobId, m!.jobId);
    // The job id's ':' is escaped in the path
    assert.equal(sent.at(-1), `GET /api/matches/${profile!.id}/freehire%3Aa`);

    const page = await api.archive(profile!.id, {
      bucket: 'old', sort: 'recent', track: 'all', place: 'all', maxKm: 0, mode: 'flessibile', country: 'all', lang: 'en', query: 'segretario',
      quick: ['employer', 'pay'], offset: 0, limit: 0,
    });
    assert.equal(page.total, 0);
    const query = new URLSearchParams(sent.at(-1)!.split('?')[1]);
    assert.deepEqual([...query.keys()].sort(), [
      'bucket', 'country', 'lang', 'limit', 'maxKm', 'mode', 'offset', 'place', 'profile', 'q', 'quick', 'sort', 'track',
    ]);
    assert.equal(query.get('mode'), 'flessibile');
    assert.equal(query.get('q'), 'segretario');
    assert.equal(query.get('quick'), 'employer,pay');

    assert.equal((await api.setState(m!, 'applied')).userState, 'applied');
    const at = new Date().toISOString();
    assert.equal((await api.setApplication(m!, { at, stage: 'interview', notes: 'Colloquio lunedì' })).application?.stage, 'interview');
    // «Ho sollecitato» and «Ricordamelo tra 4 giorni» only while it waits for an answer
    await assert.rejects(api.followUp(m!, 'later'), /Candidatura non trovata/);
    await assert.rejects(api.followUp(m!, 'soon' as 'later'), /Richiesta non valida/);
    // Each field on its own: two saved close together both stay
    await Promise.all([api.setApplication(m!, { stage: 'sent' }), api.setApplication(m!, { notes: 'Richiamano lunedì' })]);
    const kept = (await api.setApplication(m!, {})).application;
    assert.deepEqual([kept?.at, kept?.stage, kept?.notes], [at, 'sent', 'Richiamano lunedì']);
    const daysTo = (iso: string | null | undefined) => Math.round((Date.parse(iso!) - Date.now()) / 86_400_000);
    const later = (await api.followUp(m!, 'later')).application;
    assert.equal(daysTo(later?.remindAfter), SNOOZE_DAYS);
    assert.ok(later?.remindedAt, "Telegram's first reminder counts as given");
    const done = (await api.followUp(m!, 'done')).application;
    assert.equal(daysTo(done?.remindAfter), profile!.notify.followUpDays || DEFAULT_FOLLOW_UP_DAYS);
    assert.equal(done?.remindedAt, later?.remindedAt);
    assert.equal(sent.at(-1), `POST /api/matches/${profile!.id}/freehire%3Aa/follow-up`);
    const letter = await api.saveLetter(m!, { subject: 'Candidatura', email: 'Buongiorno,', message: 'Salve' });
    assert.equal(letter.edited, true);
    // No home address in the profile: the itinerary says so
    const route = await api.route(m!, { day: 'saturday', start: '09:00', end: '13:00' });
    assert.deepEqual([route.day, route.start, route.end, route.workplace], ['saturday', '09:00', '13:00', null]);
  });

  it('read the settings, the AI models, the company refresh, Telegram chats and «Stato»', async () => {
    assert.equal(typeof (await api.settings()).linkedin.enabled, 'boolean');
    assert.ok(Array.isArray((await api.models()).models));
    assert.equal(typeof (await api.companyRefreshPlan()).left, 'number');
    assert.deepEqual(await api.telegramChats(), []);
    assert.equal((await api.status()).llm.healthy, false);
  });

  it('delete a profile', async () => {
    const [profile] = await api.profiles();
    assert.deepEqual(await api.deleteProfile(profile!.id), { ok: true });
    await assert.rejects(api.deleteProfile(profile!.id), /Profilo non trovato\./);
  });
});
