import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { ArchivePage, CvPicture, Match, MatchList, Profile, Status } from '../../../shared/types.ts';

// The API through the real app (hooks and routes) on the scratch folders of test/setup.ts, without listening
// and without the background work. No request leaves: fetch fails, so the AI reads as down.
process.env.PORT = '4317';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { buildApp } = await import('../src/app.ts');
const { createMatch, getMatch, getSetting, photoOf, upsertJob } = await import('../src/db.ts');
const { notifyKey } = await import('../src/bot.ts');
const { JPEG } = await import('./jpeg.ts');
const { likeAPhoto, makePicturePdf } = await import('./pdfs.ts');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

/** A request from this computer (no password needed) */
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body !== undefined && { payload: body as object }),
});

describe('the API', () => {
  let profile: Profile;

  it('creates a profile and lists it, and says what is missing', async () => {
    const bad = await call('POST', '/api/profiles', { name: 'Alex Prova', town: 'Rho', queries: [] });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.json<{ error: string }>().error, /almeno un lavoro/);
    const r = await call('POST', '/api/profiles', { name: 'Alex Prova', town: 'Rho', queries: ['segretario'] });
    assert.equal(r.statusCode, 200);
    profile = r.json<Profile>();
    assert.deepEqual((await call('GET', '/api/profiles')).json<Profile[]>().map((p) => p.id), [profile.id]);
  });

  it('lists its jobs, with how many each excluded word discarded', async () => {
    const job = (id: string, title: string) => upsertJob({
      source: 'freehire', sourceId: id, title, company: `Studio ${id}`, location: 'Rho (MI)', url: `https://example.com/${id}`,
    }).row.id;
    createMatch(job('a', 'Segretario/a'), profile.id, 'segretario', null);
    createMatch(job('b', 'Venditore/trice a provvigioni'), profile.id, 'segretario', { kind: 'keyword', value: 'provvigion' });
    const r = await call('GET', `/api/matches?profile=${profile.id}`);
    assert.equal(r.statusCode, 200);
    const list = r.json<MatchList>();
    // The filtered one is in the archive, not in "Da vedere"
    assert.deepEqual(list.matches.map((m) => m.jobId), ['freehire:a']);
    assert.deepEqual(list.exclusions, { provvigion: 1 });
    assert.deepEqual(list.seenPlaces, ['Rho']);
  });

  it('pages the archive, and refuses an unknown list or profile', async () => {
    const r = await call('GET', `/api/matches/archive?profile=${profile.id}&bucket=filtered`);
    assert.equal(r.statusCode, 200);
    const page = r.json<ArchivePage>();
    assert.equal(page.total, 1);
    assert.equal(page.matches[0]?.filterReason, 'Escluso: contiene «provvigion»');
    assert.deepEqual(page.quickCounts, { address: 0, employer: 1, pay: 0, rated: 0, unrated: 0 });
    // The quick filters on, by name (an unknown one is left out)
    const quick = async (names: string) =>
      (await call('GET', `/api/matches/archive?profile=${profile.id}&bucket=filtered&quick=${names}`)).json<ArchivePage>().total;
    assert.equal(await quick('employer,boh'), 1);
    assert.equal(await quick('employer,pay'), 0);
    // «Come si lavora», «Paese», «Lingue» (an unknown value is any): the posting in Rho doesn't say how one works
    const work = async (q: string) =>
      (await call('GET', `/api/matches/archive?profile=${profile.id}&bucket=filtered&${q}`)).json<ArchivePage>().total;
    assert.equal(await work('mode=sede&country=italia&lang=italiano'), 1);
    assert.equal(await work('mode=remoto'), 0);
    assert.equal(await work('mode=boh&country=&lang=xx'), 1);
    assert.equal((await call('GET', `/api/matches/archive?profile=${profile.id}&bucket=boh`)).statusCode, 400);
    assert.equal((await call('GET', '/api/matches/archive?profile=nobody&bucket=old')).statusCode, 404);
  });

  it('searches the lists of the profile asked for alone, by title, company, place and text (#336)', async () => {
    const [one, two] = await Promise.all(['Uno', 'Due'].map(async (name) =>
      (await call('POST', '/api/profiles', { name: `Prova ${name}`, town: 'Rho', queries: ['magazziniere'] })).json<Profile>().id)) as [string, string];
    for (const [id, owner] of [['uno', one], ['due', two]] as const) {
      createMatch(upsertJob({
        source: 'freehire', sourceId: id, title: 'Magazziniere/a', company: `Ditta ${id}`, location: 'Rho (MI)', url: `https://example.com/${id}`,
        description: 'Serve il patentino del muletto.',
      }).row.id, owner, 'magazziniere', { kind: 'keyword', value: 'magazzin' });
    }
    const found = async (q: string) => (await call('GET', `/api/matches/archive?profile=${one}&bucket=filtered&q=${q}&limit=8`)).json<ArchivePage>();
    const page = await found('magazziniere');
    assert.deepEqual([page.total, ...page.matches.map((m) => m.jobId)], [1, 'freehire:uno']);
    assert.deepEqual((await found('muletto')).matches.map((m) => m.jobId), ['freehire:uno']);
    assert.equal((await found('excel')).total, 0);
    for (const id of [one, two]) await call('DELETE', `/api/profiles/${id}`);
  });

  it('saves a job, and refuses a state it doesn\'t know or a job it doesn\'t have', async () => {
    const r = await call('PATCH', `/api/matches/${profile.id}/freehire:a`, { userState: 'saved' });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json<Match>().userState, 'saved');
    assert.equal(getMatch('freehire:a', profile.id)?.userState, 'saved');
    assert.equal((await call('PATCH', `/api/matches/${profile.id}/freehire:a`, { userState: 'boh' })).statusCode, 400);
    assert.equal((await call('PATCH', `/api/matches/${profile.id}/freehire:zzz`, { userState: 'saved' })).statusCode, 404);
    const one = await call('GET', `/api/matches/${profile.id}/freehire:a`);
    assert.equal(one.json<Match>().description, null);
  });

  it('keeps a photo without its hidden data, refuses what isn\'t one, and offers the CV\'s only until there is one (#337)', async () => {
    const url = `/api/profiles/${profile.id}/photo`;
    const get = async (query = '') => (await call('GET', url + query)).json<{ photo: string | null; fromCv: CvPicture[] }>();
    assert.deepEqual(await get('?cv=1'), { photo: null, fromCv: [] });

    // The same portrait in two CVs is offered once
    const cv = (paint: typeof likeAPhoto) => ({ fileName: 'cv.pdf', data: Buffer.from(makePicturePdf([{ width: 134, height: 142, paint }])).toString('base64') });
    for (let i = 0; i < 2; i++) assert.equal((await call('POST', `/api/profiles/${profile.id}/cv`, cv(likeAPhoto))).statusCode, 200);
    const { fromCv } = await get('?cv=1');
    assert.deepEqual(fromCv.map((p) => [p.width, p.height, Buffer.from(p.rgba, 'base64').length]), [[134, 142, 134 * 142 * 4]]);
    assert.deepEqual(await get(), { photo: null, fromCv: [] });

    for (const body of [{}, { jpeg: 5 }, { jpeg: Buffer.from('non è una foto').toString('base64') }]) {
      const r = await call('PUT', url, body);
      assert.equal(r.statusCode, 400);
      assert.match(r.json<{ error: string }>().error, /^Non è un'immagine che posso usare/);
    }
    assert.equal((await call('PUT', url, { jpeg: JPEG.toString('base64') })).statusCode, 200);
    const { photo, fromCv: none } = await get('?cv=1');
    assert.deepEqual(none, []);
    assert.match(photo!, /^data:image\/jpeg;base64,/);
    assert.equal(Buffer.from(photo!.split(',')[1]!, 'base64').includes('JFIF'), false);
    assert.equal(photoOf(profile.id), photo);

    assert.deepEqual((await call('DELETE', url)).json(), { photo: null });
    assert.equal((await get()).photo, null);
  });

  it('remembers when alerts were switched on, so older jobs are never sent', async () => {
    assert.equal(getSetting(notifyKey(profile.id)), undefined);
    // Same searches: no source is asked again
    const r = await call('PUT', `/api/profiles/${profile.id}`, { ...profile, notify: { ...profile.notify, telegram: true } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json<{ searchStarted: boolean }>().searchStarted, false);
    assert.ok(Date.parse(getSetting(notifyKey(profile.id)) ?? '') > Date.now() - 60_000);
  });

  it('tells «Stato» the AI is down, and lists the sources', async () => {
    const r = await call('GET', '/api/status');
    assert.equal(r.statusCode, 200);
    const status = r.json<Status>();
    assert.equal(status.llm.healthy, false);
    assert.deepEqual(status.sources.map((s) => s.id).sort(), ['adzuna', 'cliclavoro', 'freehire', 'jooble', 'linkedin']);
    assert.deepEqual(status.lanUrls, []);
  });

  it('puts the security headers on every answer and refuses a write that isn\'t JSON', async () => {
    const r = await call('GET', '/api/profiles');
    assert.match(String(r.headers['content-security-policy']), /frame-ancestors 'none'/);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    const form = await app.inject({
      method: 'POST', url: '/api/profiles', remoteAddress: '127.0.0.1',
      headers: { host: '127.0.0.1:4317', 'content-type': 'application/x-www-form-urlencoded' }, payload: 'name=x',
    });
    assert.equal(form.statusCode, 415);
    // Another device without the password (none is set here: it can't get in at all)
    const lan = await app.inject({ method: 'GET', url: '/api/profiles', remoteAddress: '192.168.1.50', headers: { host: '127.0.0.1:4317' } });
    assert.equal(lan.statusCode, 403);
  });

  it('deletes a profile with its jobs\' scores, states and settings', async () => {
    const r = await call('DELETE', `/api/profiles/${profile.id}`);
    assert.equal(r.statusCode, 200);
    assert.equal(getMatch('freehire:a', profile.id), undefined);
    assert.equal(getSetting(notifyKey(profile.id)), undefined);
    assert.deepEqual((await call('GET', '/api/profiles')).json(), []);
    assert.equal((await call('DELETE', `/api/profiles/${profile.id}`)).statusCode, 404);
  });
});

describe('signing in, when AUTH_MODE is not household (the default)', () => {
  it('says so, and the people routes don\'t exist', async () => {
    const state = (await call('GET', '/api/auth')).json<{ mode: string; user: unknown; door: boolean }>();
    assert.deepEqual([state.mode, state.user, state.door], ['none', null, false]);
    for (const [method, url] of [['POST', '/api/auth/sign-in'], ['POST', '/api/auth/first-user'], ['GET', '/api/users'], ['POST', '/api/users']] as const) {
      assert.equal((await call(method, url, method === 'GET' ? undefined : {})).statusCode, 404, url);
    }
  });
});
