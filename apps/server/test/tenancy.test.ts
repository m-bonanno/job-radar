import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { AuthState, Household, Match, MatchList, Person, PlaceCheck, Profile, Status } from '../../../shared/types.ts';

// Each person sees only their own profiles (AUTH_MODE=household, tenancy.ts): every route of ApiRoutes is called by
// one person with another's profile and job, and must answer 404 as for a profile that doesn't exist. A new route
// that names a profile must be listed in PROFILE_ROUTES, one that doesn't in OTHER_ROUTES, or this file fails.
// Invented names only; scratch folders of test/setup.ts.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'household';
process.env.UI_PASSWORD = 'casa-di-prova';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const db = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { addClient, broadcast } = await import('../src/events.ts');
const { sessionAudience } = await import('../src/tenancy.ts');
const { ADMIN_ROUTES } = await import('../src/access.ts');
const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
function call(method: Method, url: string, cookie: string, body?: unknown) {
  return app.inject({
    method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317', cookie },
    ...(body !== undefined && { payload: body as object }),
  });
}
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie'] ?? '').split(';')[0]!;
const tokenHash = (cookie: string) => createHash('sha256').update(cookie.split('=')[1]!).digest('hex');

/** Admin Alex, members Bea and Cris (no PINs: this computer), each with a profile; and one profile that's nobody's */
const who = { alex: '', bea: '', cris: '' };
const ids = { bea: '', cris: '', nobody: '', job: '' };

async function signIn(person: Person) {
  return cookieOf(await call('POST', '/api/auth/sign-in', '', { userId: person.id }));
}
async function newProfile(cookie: string, name: string) {
  return (await call('POST', '/api/profiles', cookie, { name, town: 'Rho', queries: ['segretario'] })).json<Profile>().id;
}

before(async () => {
  const first = await call('POST', '/api/auth/first-user', '', { name: 'Alex Prova' });
  who.alex = cookieOf(first);
  const add = async (name: string) => (await call('POST', '/api/users', who.alex, { name, role: 'member' })).json<Person>();
  const [bea, cris] = [await add('Bea Prova'), await add('Cris Prova')];
  who.bea = await signIn(bea);
  who.cris = await signIn(cris);
  ids.bea = await newProfile(who.bea, 'Bea Prova');
  ids.cris = await newProfile(who.cris, 'Cris Prova');
  ids.nobody = await newProfile(who.alex, 'Senza nessuno');
  await call('PUT', `/api/profiles/${ids.nobody}/owner`, who.alex, { userId: null });
  ids.job = db.upsertJob({
    source: 'freehire', sourceId: 'bea-1', title: 'Segretario/a', company: 'Studio Prova', location: 'Rho (MI)',
    url: 'https://example.com/bea-1',
  }).row.id;
  db.createMatch(ids.job, ids.bea, 'segretario', null);
});

// ---- every route -------------------------------------------------------------------------------------

/** How a route names a profile: Cris calls each with Bea's profile (and her job) */
const PROFILE_ROUTES: Record<string, (p: string, job: string) => { url: string; body?: unknown }> = {
  'PUT /api/profiles/:id': (p) => ({ url: `/api/profiles/${p}`, body: {} }),
  'DELETE /api/profiles/:id': (p) => ({ url: `/api/profiles/${p}` }),
  'PUT /api/profiles/:id/home-point': (p) => ({ url: `/api/profiles/${p}/home-point`, body: { lat: 45.5, lon: 9.1 } }),
  'POST /api/profiles/:id/telegram-link': (p) => ({ url: `/api/profiles/${p}/telegram-link` }),
  'POST /api/profiles/:id/cv': (p) => ({ url: `/api/profiles/${p}/cv`, body: { fileName: 'cv.pdf', data: '' } }),
  'POST /api/profiles/:id/cv/remove': (p) => ({ url: `/api/profiles/${p}/cv/remove`, body: { file: 'cv.pdf' } }),
  'POST /api/profiles/:id/rescore': (p) => ({ url: `/api/profiles/${p}/rescore` }),
  'POST /api/profiles/:id/jobs': (p) => ({ url: `/api/profiles/${p}/jobs`, body: { text: 'Cercasi segretario/a', url: '' } }),
  'GET /api/areas': (p) => ({ url: `/api/areas?profile=${p}` }),
  'GET /api/profiles/:id/taste': (p) => ({ url: `/api/profiles/${p}/taste` }),
  'GET /api/profiles/:id/has-from-cv': (p) => ({ url: `/api/profiles/${p}/has-from-cv` }),
  'GET /api/profiles/:id/cv-doc': (p) => ({ url: `/api/profiles/${p}/cv-doc` }),
  'PUT /api/profiles/:id/cv-doc': (p) => ({ url: `/api/profiles/${p}/cv-doc`, body: {} }),
  'POST /api/profiles/:id/cv-doc/from-cv': (p) => ({ url: `/api/profiles/${p}/cv-doc/from-cv` }),
  'GET /api/profiles/:id/career': (p) => ({ url: `/api/profiles/${p}/career` }),
  'PUT /api/profiles/:id/career': (p) => ({ url: `/api/profiles/${p}/career`, body: { pay: [] } }),
  'POST /api/profiles/:id/career/comment': (p) => ({ url: `/api/profiles/${p}/career/comment` }),
  'GET /api/profiles/:id/photo': (p) => ({ url: `/api/profiles/${p}/photo?cv=1` }),
  'PUT /api/profiles/:id/photo': (p) => ({ url: `/api/profiles/${p}/photo`, body: { jpeg: '' } }),
  'DELETE /api/profiles/:id/photo': (p) => ({ url: `/api/profiles/${p}/photo` }),
  'POST /api/matches/:profileId/:jobId/cv': (p, j) => ({ url: `/api/matches/${p}/${j}/cv` }),
  'PUT /api/profiles/:id/taste': (p) => ({ url: `/api/profiles/${p}/taste`, body: {} }),
  'DELETE /api/profiles/:id/taste': (p) => ({ url: `/api/profiles/${p}/taste` }),
  'GET /api/profiles/:id/ai': (p) => ({ url: `/api/profiles/${p}/ai` }),
  'PUT /api/profiles/:id/ai': (p) => ({ url: `/api/profiles/${p}/ai`, body: { provider: 'anthropic', model: 'claude-haiku-5-5' } }),
  'DELETE /api/profiles/:id/ai': (p) => ({ url: `/api/profiles/${p}/ai` }),
  'PUT /api/profiles/:id/ai/limit': (p) => ({ url: `/api/profiles/${p}/ai/limit`, body: { monthly: 5 } }),
  'GET /api/matches': (p) => ({ url: `/api/matches?profile=${p}` }),
  'GET /api/matches/archive': (p) => ({ url: `/api/matches/archive?profile=${p}&bucket=all&q=studio` }),
  'GET /api/matches/:profileId/:jobId': (p, j) => ({ url: `/api/matches/${p}/${j}` }),
  'PATCH /api/matches/:profileId/:jobId': (p, j) => ({ url: `/api/matches/${p}/${j}`, body: { userState: 'hidden' } }),
  'PUT /api/matches/:profileId/:jobId/rating': (p, j) => ({ url: `/api/matches/${p}/${j}/rating`, body: { stars: 1, reasons: [], note: '' } }),
  'DELETE /api/matches/:profileId/:jobId/rating': (p, j) => ({ url: `/api/matches/${p}/${j}/rating` }),
  'POST /api/matches/:profileId/:jobId/letter': (p, j) => ({ url: `/api/matches/${p}/${j}/letter`, body: {} }),
  'PUT /api/matches/:profileId/:jobId/letter': (p, j) => ({ url: `/api/matches/${p}/${j}/letter`, body: { subject: 'x', email: '', message: 'x' } }),
  'POST /api/matches/:profileId/:jobId/interview': (p, j) => ({ url: `/api/matches/${p}/${j}/interview` }),
  'POST /api/matches/:profileId/:jobId/interview/telegram': (p, j) => ({ url: `/api/matches/${p}/${j}/interview/telegram`, body: {} }),
  'PUT /api/matches/:profileId/:jobId/application': (p, j) => ({ url: `/api/matches/${p}/${j}/application`, body: { at: null, stage: 'sent', notes: '' } }),
  'PUT /api/matches/:profileId/:jobId/application/interview': (p, j) => ({ url: `/api/matches/${p}/${j}/application/interview`, body: { at: '' } }),
  'POST /api/matches/:profileId/:jobId/follow-up': (p, j) => ({ url: `/api/matches/${p}/${j}/follow-up`, body: { action: 'later' } }),
  'PUT /api/matches/:profileId/:jobId/workplace': (p, j) => ({ url: `/api/matches/${p}/${j}/workplace`, body: { address: 'Via Prova 1' } }),
  'POST /api/matches/:profileId/:jobId/place-report': (p, j) => ({ url: `/api/matches/${p}/${j}/place-report`, body: { place: true, km: false, bus: false, address: '', note: '' } }),
  'GET /api/route': (p, j) => ({ url: `/api/route?profile=${p}&job=${encodeURIComponent(j)}` }),
  'POST /api/telegram/test': (p) => ({ url: '/api/telegram/test', body: { profileId: p } }),
  'POST /api/telegram/resend': (p) => ({ url: '/api/telegram/resend', body: { profileId: p } }),
};

/** Routes that name no profile, and why that is fine */
const OTHER_ROUTES: Record<string, string> = {
  'GET /api/profiles': 'the list: only one\'s own (below)',
  'POST /api/profiles': 'a new profile is its maker\'s',
  'PUT /api/profiles/:id/owner': 'admins only: whose any profile is',
  'GET /api/settings': 'admins only', 'PUT /api/settings': 'admins only',
  'GET /api/companies/refresh': 'admins only', 'POST /api/companies/refresh': 'admins only',
  'GET /api/models': 'admins only', 'POST /api/models/download': 'admins only', 'POST /api/models/cancel': 'admins only',
  'POST /api/models/select': 'admins only', 'POST /api/models/remove': 'admins only', 'POST /api/models/own': 'admins only', 'POST /api/models/off': 'admins only',
  'GET /api/telegram/chats': 'the channels and groups the household\'s bot was added to; private chats only one\'s own (visibleChats)',
  'GET /api/status': 'without Stato\'s technical parts for members (below)',
  'GET /api/notifications': 'each person\'s own rows: their profiles\', and the rows of none only for admins (audience in routes/notifications.ts)',
  'POST /api/notifications/read': 'only rows the person sees are marked (readNotifications\' audience)',
  'POST /api/poll': 'admins only',
  'POST /api/update/check': 'admins only: asking GitHub for a new version now, as updating',
  'POST /api/update/install': 'admins only: updating the desktop app, as installing it',
  'PUT /api/desktop': 'admins only: whether the desktop app starts with the computer',
  'PUT /api/desktop/phone': 'admins only, from this computer: opening it to the home network concerns everyone',
  'PUT /api/desktop/household': 'admins only, from this computer: who signs in concerns everyone',
  'POST /api/desktop/quit': 'admins only, from this computer: quitting the desktop app stops it for everyone',
  'POST /api/desktop/open': 'admins only, from this computer: the app\'s folders hold everyone\'s CVs and the keys',
  'GET /api/transit/feeds': 'admins only: Impostazioni → «Autobus», the timetables every profile uses',
  'GET /api/transit/catalog': 'admins only: the timetables around the homes, for Impostazioni → «Autobus»',
  'PUT /api/transit/feeds': 'admins only: choosing the timetables every profile uses',
  'POST /api/transit/feeds/refresh': 'admins only: downloading the chosen timetables again',
  'DELETE /api/transit/feeds': 'admins only: removing the timetables every profile uses',
  'GET /api/place-reports': 'admins only: the reports are addressed to them, the numbers name no posting (below)',
  'PUT /api/place-reports/:id': 'admins only: a report looked at',
  'GET /api/auth': 'signing in', 'POST /api/auth/people': 'signing in', 'POST /api/auth/sign-in': 'signing in',
  'POST /api/auth/first-user': 'signing in', 'POST /api/auth/sign-out': 'signing in', 'PUT /api/auth/pin': 'one\'s own PIN',
  'GET /api/users': 'admins only', 'POST /api/users': 'admins only', 'PUT /api/users/:id': 'admins only',
  'DELETE /api/users/:id': 'admins only',
  'GET /api/household-ai': 'admins only: the household\'s keys, and every profile by name as in «Persone»',
  'PUT /api/household-ai': 'admins only', 'DELETE /api/household-ai/:provider': 'admins only',
  'PUT /api/household-ai/profiles/:profileId': 'admins only: whether any profile may use the household\'s key',
};

/** Every key of ApiRoutes, read from shared/api.ts */
function apiRoutes(): string[] {
  const text = readFileSync(new URL('../../../shared/api.ts', import.meta.url), 'utf8');
  const block = text.slice(text.indexOf('export interface ApiRoutes'), text.indexOf('\n}\n', text.indexOf('export interface ApiRoutes')));
  return [...block.matchAll(/^ {2}'((?:GET|POST|PUT|PATCH|DELETE) \/api\/[^']*)':/gm)].map((m) => m[1]!);
}

describe('every route', () => {
  it('is listed: naming a profile (checked below) or not, with the reason', () => {
    const routes = apiRoutes();
    assert.ok(routes.length > 40, 'ApiRoutes read from shared/api.ts');
    for (const r of routes) assert.ok(r in PROFILE_ROUTES !== r in OTHER_ROUTES, `${r}: add it to PROFILE_ROUTES or OTHER_ROUTES`);
    for (const r of [...Object.keys(PROFILE_ROUTES), ...Object.keys(OTHER_ROUTES)]) assert.ok(routes.includes(r), `${r} is not in ApiRoutes`);
    // The ones said to be for admins are the ones access.ts keeps for them
    const adminsOnly = Object.entries(OTHER_ROUTES).filter(([, why]) => why.startsWith('admins only')).map(([r]) => r);
    assert.deepEqual(adminsOnly.sort(), [...ADMIN_ROUTES].sort());
  });

  it('answers 404 to someone else\'s profile, as to one that doesn\'t exist, and changes nothing', async () => {
    for (const [route, make] of Object.entries(PROFILE_ROUTES)) {
      const method = route.split(' ')[0] as Method;
      const { url, body } = make(ids.bea, ids.job);
      for (const cookie of [who.cris, who.alex]) {
        const r = await call(method, url, cookie, body);
        assert.equal(r.statusCode, 404, `${route} as ${cookie === who.cris ? 'another member' : 'an admin'}`);
        assert.equal(r.json<{ error: string }>().error, 'Profilo non trovato.', route);
      }
    }
    const still = await call('GET', `/api/matches/${ids.bea}/${ids.job}`, who.bea);
    assert.equal(still.statusCode, 200);
    assert.equal(still.json<Match>().userState, 'new');
    assert.equal(still.json<Match>().rating, null);
  });

  it('works for the profile\'s own person, and for nobody\'s profiles only for admins', async () => {
    assert.equal((await call('GET', `/api/profiles/${ids.bea}/taste`, who.bea)).statusCode, 200);
    assert.equal((await call('GET', `/api/export.csv?profile=${ids.bea}`, who.bea)).statusCode, 200);
    assert.equal((await call('GET', `/api/profiles/${ids.nobody}/taste`, who.alex)).statusCode, 200);
    assert.equal((await call('GET', `/api/profiles/${ids.nobody}/taste`, who.cris)).statusCode, 404);
  });

  it('checks the downloads (CSV, calendar) and odd values too', async () => {
    assert.equal((await call('GET', `/api/export.csv?profile=${ids.bea}`, who.cris)).statusCode, 404);
    for (const cookie of [who.cris, who.alex]) {
      const r = await call('GET', `/api/interview.ics?profile=${ids.bea}&job=${encodeURIComponent(ids.job)}`, cookie);
      assert.equal(r.json<{ error: string }>().error, 'Profilo non trovato.');
    }
    // The same name twice in a query, a number in a body
    assert.equal((await call('GET', `/api/matches?profile=${ids.cris}&profile=${ids.bea}`, who.cris)).statusCode, 404);
    assert.equal((await call('POST', '/api/telegram/resend', who.cris, { profileId: 7 })).statusCode, 404);
  });
});

// ---- lists --------------------------------------------------------------------------------------------

describe('lists', () => {
  it('give each person their own profiles, and admins nobody\'s too', async () => {
    const names = async (cookie: string) => (await call('GET', '/api/profiles', cookie)).json<Profile[]>().map((p) => p.id);
    assert.deepEqual(await names(who.bea), [ids.bea]);
    assert.deepEqual(await names(who.cris), [ids.cris]);
    assert.deepEqual(await names(who.alex), [ids.nobody]);
  });

  it('give the postings of one\'s own first profile when none is named', async () => {
    const r = await call('GET', '/api/matches', who.cris);
    assert.deepEqual(r.json<MatchList>().matches, []);
    assert.deepEqual((await call('GET', '/api/matches', who.bea)).json<MatchList>().matches.map((m) => m.jobId), [ids.job]);
  });

  it('show an admin every profile by name only in «Persone», to say whose it is', async () => {
    const { profiles } = (await call('GET', '/api/users', who.alex)).json<Household>();
    assert.deepEqual(profiles.map((p) => p.id).sort(), [ids.bea, ids.cris, ids.nobody].sort());
    // Plus which AI key it uses, if one on the internet: giving it away asks first, as that choice doesn't pass
    assert.deepEqual(Object.keys(profiles[0]!).sort(), ['cloud', 'id', 'name']);
    assert.deepEqual(profiles.map((p) => p.cloud), [null, null, null]);
  });

  it('give admins the «Posizione sbagliata?» reports people send them, and Stato\'s numbers, never members', async () => {
    const sent = await call('POST', `/api/matches/${ids.bea}/${encodeURIComponent(ids.job)}/place-report`, who.bea,
      { place: true, km: false, bus: false, address: '', note: '' });
    assert.equal(sent.statusCode, 200);
    assert.equal((await call('GET', '/api/place-reports', who.bea)).statusCode, 403);
    const check = (await call('GET', '/api/place-reports', who.alex)).json<PlaceCheck>();
    assert.deepEqual(check.profiles.map((n) => n.profileId).sort(), [ids.bea, ids.cris, ids.nobody].sort());
    assert.deepEqual(check.reports.map((r) => [r.profileId, r.title]), [[ids.bea, 'Segretario/a']]);
    const id = check.reports[0]!.id;
    assert.equal((await call('PUT', `/api/place-reports/${id}`, who.cris, { closed: true })).statusCode, 403);
    assert.equal((await call('PUT', `/api/place-reports/${id}`, who.alex, { closed: true })).statusCode, 200);
    assert.equal(db.openPlaceReports([ids.bea]).length, 0);
  });

  it('tell each person which of their own profiles have no AI, and nobody else\'s (#225)', async () => {
    const status = async (cookie: string) => (await call('GET', '/api/status', cookie)).json<Status>();
    assert.equal((await status(who.alex)).llm.setup, 'no-model', 'no model in the scratch folder: no profile here has an AI');
    assert.deepEqual((await status(who.cris)).llm.noAi, [ids.cris]);
    assert.deepEqual((await status(who.bea)).llm.noAi, [ids.bea]);
    // An admin: their own and the ones that are nobody's
    assert.deepEqual((await status(who.alex)).llm.noAi, [ids.nobody]);
  });

  it('leave Stato\'s technical parts out for members', async () => {
    const member = (await call('GET', '/api/status', who.cris)).json<Status>();
    assert.deepEqual([member.problems, member.lanUrls, member.usage, member.backup], [[], [], { brave: null, adzuna: null }, { lastAt: null, count: 0 }]);
    assert.deepEqual(member.recent.week, { found: 0, filtered: 0, evaluated: 0, good: 0, sent: 0 });
    assert.ok(member.sources.every((s) => s.fitsWeek === 0 && s.lastError === null));
    assert.equal((await call('GET', '/api/status', who.alex)).statusCode, 200);
  });
});

// ---- live events --------------------------------------------------------------------------------------

/** A page listening to /api/events, as the server sees it */
function listener(cookie: string) {
  const got: string[] = [];
  let close = () => {};
  let ended = false;
  const res = {
    writeHead: () => res, write: (s: string) => got.push(s), end: () => {
      ended = true;
      close();
    },
    on: (event: string, fn: () => void) => {
      if (event === 'close') close = fn;
    },
  };
  addClient(res as unknown as ServerResponse, undefined, sessionAudience(tokenHash(cookie)));
  return { events: () => got.filter((s) => s.startsWith('event:')).map((s) => s.split('\n')[0]!.slice(7)), ended: () => ended, stop: () => close() };
}

describe('live events', () => {
  it('reach only the people who see the profile, follow a change of owner, and stop with the session', async () => {
    const bea = listener(who.bea);
    const cris = listener(who.cris);
    try {
      broadcast('match', db.getMatch(ids.job, ids.bea));
      broadcast('taste', { profileId: ids.bea });
      broadcast('jobs', {});
      broadcast('status', {});
      assert.deepEqual(bea.events(), ['match', 'taste', 'jobs', 'status']);
      assert.deepEqual(cris.events(), ['jobs', 'status']);

      // Bea's profile given to Cris: from the next event on
      const people = (await call('GET', '/api/users', who.alex)).json<Household>().people;
      const crisId = people.find((p) => p.name === 'Cris Prova')!.id;
      assert.equal((await call('PUT', `/api/profiles/${ids.bea}/owner`, who.alex, { userId: crisId })).statusCode, 200);
      broadcast('profile', { profileId: ids.bea });
      assert.deepEqual(cris.events().at(-1), 'profile');
      assert.notEqual(bea.events().at(-1), 'profile');

      // Signed out: the stream closes at the next event
      const out = await call('POST', '/api/auth/sign-out', who.cris);
      assert.equal(out.json<AuthState>().user, null);
      broadcast('status', {});
      assert.ok(cris.ended());
      assert.ok(!bea.ended());
    } finally {
      bea.stop();
      cris.stop();
    }
  });
});
