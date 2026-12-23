import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import type { AuthState, Household, Person, PersonDetail, Profile } from '../../../shared/types.ts';

// Signing in at home (AUTH_MODE=household): the first person, names and PINs, the household's password from other
// devices, session cookies, admins' areas. Scratch folders of test/setup.ts; these settings win over this PC's .env.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'household';
process.env.UI_PASSWORD = 'casa-di-prova';
process.env.ALLOWED_HOSTS = 'pc.tail1234.ts.net';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { config } = await import('../src/config.ts');
const db = await import('../src/db.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { buildApp } = await import('../src/app.ts');
const { JPEG } = await import('./jpeg.ts');
const { likeAPhoto, makePicturePdf } = await import('./pdfs.ts');
const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const HOST = '127.0.0.1:4317';
let lanAddress = 10;
/** Another device of the home network, a new address each time (wrong guesses are counted per address) */
const newDevice = () => `192.168.1.${lanAddress++}`;

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
function call(method: Method, url: string, opts: { body?: object; cookie?: string; from?: string; headers?: Record<string, string> } = {}) {
  return app.inject({
    method, url, remoteAddress: opts.from ?? '127.0.0.1',
    headers: { host: HOST, ...(opts.cookie && { cookie: opts.cookie }), ...opts.headers },
    ...(opts.body && { payload: opts.body }),
  });
}

/** The cookie a reply set, as the browser sends it back ("jr_session=…") */
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie'] ?? '').split(';')[0]!;

function profile(id: string) {
  const p = validateProfile({
    id, name: 'Profilo di prova', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
  return p;
}

let admin: Person;
let adminCookie = '';
let member: Person;

describe('before anyone is created', () => {
  it('lets only the sign-in screen through, from this computer too', async () => {
    const r = await call('GET', '/api/profiles');
    assert.equal(r.statusCode, 401);
    assert.equal(r.json<{ signIn: boolean }>().signIn, true);
    const state = (await call('GET', '/api/auth')).json<AuthState>();
    assert.deepEqual(state, { mode: 'household', user: null, door: false, firstRun: true, thisComputer: true, people: null });
  });

  it('creates the first person, an admin, from this computer only, with the profiles that exist', async () => {
    const old = profile('aaa000000001');
    const lan = await call('POST', '/api/auth/first-user', { body: { name: 'Alex Prova', pin: '2468' }, from: newDevice() });
    assert.equal(lan.statusCode, 403);
    const bad = await call('POST', '/api/auth/first-user', { body: { name: 'Alex Prova', pin: '12' } });
    assert.equal(bad.json<{ error: string }>().error, 'Il PIN è fatto di 4-8 cifre');

    const r = await call('POST', '/api/auth/first-user', { body: { name: '  Alex   Prova ', pin: '2468' } });
    assert.equal(r.statusCode, 200);
    const state = r.json<AuthState>();
    admin = state.user!;
    assert.deepEqual({ ...admin, id: '' }, { id: '', name: 'Alex Prova', role: 'admin', hasPin: true, profileId: old.id, photo: null });
    assert.equal(db.ownerOf(old.id), admin.id);
    // Plain HTTP on this computer: no __Host- prefix and no Secure (the browser would refuse it)
    const set = String(r.headers['set-cookie']);
    assert.match(set, /^jr_session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=5184000; HttpOnly; SameSite=Strict$/);
    adminCookie = cookieOf(r);
    assert.equal((await call('GET', '/api/profiles', { cookie: adminCookie })).statusCode, 200);

    const again = await call('POST', '/api/auth/first-user', { body: { name: 'Sam Prova' } });
    assert.equal(again.statusCode, 409);
  });

  it('keeps only the PIN\'s argon2id hash and the session token\'s SHA-256', () => {
    const row = db.db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(admin.id) as { pin_hash: string };
    assert.match(row.pin_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    const token = adminCookie.split('=')[1]!;
    const sessions = db.db.prepare('SELECT token_hash FROM sessions').all() as { token_hash: string }[];
    assert.deepEqual(sessions.map((s) => s.token_hash), [createHash('sha256').update(token).digest('hex')]);
  });
});

describe('signing in', () => {
  it('on this computer: the names, then the PIN; a wrong PIN is refused, each sign-in is a new session', async () => {
    const state = (await call('GET', '/api/auth')).json<AuthState>();
    assert.deepEqual(state.people?.map((p) => p.name), ['Alex Prova']);
    assert.equal(state.door, false);
    const wrong = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '1111' } });
    assert.deepEqual([wrong.statusCode, wrong.json<{ error: string }>().error], [401, 'PIN sbagliato']);
    const r = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468' }, cookie: adminCookie });
    assert.equal(r.statusCode, 200);
    assert.notEqual(cookieOf(r), adminCookie);
    // The session the device had ends with the new one
    assert.equal((await call('GET', '/api/profiles', { cookie: adminCookie })).statusCode, 401);
    adminCookie = cookieOf(r);
  });

  it('refuses a made-up or ended session', async () => {
    const made = `jr_session=${'A'.repeat(43)}`;
    assert.equal((await call('GET', '/api/profiles', { cookie: made })).statusCode, 401);
    const r = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468' } });
    const cookie = cookieOf(r);
    const out = await call('POST', '/api/auth/sign-out', { cookie });
    assert.match(String(out.headers['set-cookie']), /^jr_session=; Path=\/; Max-Age=0;/);
    assert.equal(out.json<AuthState>().user, null);
    assert.equal((await call('GET', '/api/profiles', { cookie })).statusCode, 401);
  });

  it('from another device asks the household\'s password first, never shows the names without it', async () => {
    const from = newDevice();
    const state = (await call('GET', '/api/auth', { from })).json<AuthState>();
    assert.deepEqual([state.door, state.people, state.thisComputer], [true, null, false]);
    assert.equal((await call('POST', '/api/auth/people', { body: { password: 'sbagliata' }, from })).statusCode, 401);
    const list = await call('POST', '/api/auth/people', { body: { password: 'casa-di-prova' }, from });
    assert.deepEqual(list.json<Person[]>().map((p) => p.name), ['Alex Prova']);
    const noDoor = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468' }, from });
    assert.equal(noDoor.statusCode, 401);
    const ok = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468', password: 'casa-di-prova' }, from });
    assert.equal(ok.statusCode, 200);
    assert.equal((await call('GET', '/api/profiles', { cookie: cookieOf(ok), from })).statusCode, 200);
  });

  it('stops an address after 5 wrong guesses', async () => {
    const from = newDevice();
    for (let i = 0; i < 5; i++) {
      await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '0000', password: 'casa-di-prova' }, from });
    }
    const r = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468', password: 'casa-di-prova' }, from });
    assert.equal(r.statusCode, 429);
    assert.ok(Number(r.headers['retry-after']) > 0);
    // The sign-in screen shows how long to wait
    assert.equal(r.json<{ error: string }>().error, 'Troppi tentativi: riprova tra 10 minuti.');
  });

  it('through HTTPS (Tailscale serve) sets a __Host- cookie with Secure', async () => {
    const r = await call('POST', '/api/auth/sign-in', {
      body: { userId: admin.id, pin: '2468', password: 'casa-di-prova' },
      headers: { host: 'pc.tail1234.ts.net', 'x-forwarded-for': '100.64.0.9' },
    });
    assert.equal(r.statusCode, 200);
    assert.match(String(r.headers['set-cookie']), /^__Host-jr_session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=5184000; HttpOnly; SameSite=Strict; Secure$/);
  });

  it('renews a session used a day after it was last renewed', async () => {
    const r = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468' } });
    const cookie = cookieOf(r);
    const hash = createHash('sha256').update(cookie.split('=')[1]!).digest('hex');
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    db.db.prepare('UPDATE sessions SET renewed_at = ?, expires_at = ? WHERE token_hash = ?').run(twoDaysAgo, new Date(Date.now() + 3_600_000).toISOString(), hash);
    const used = await call('GET', '/api/profiles', { cookie });
    assert.equal(used.statusCode, 200);
    assert.equal(cookieOf(used), cookie);
    const row = db.db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').get(hash) as { expires_at: string };
    assert.ok(Date.parse(row.expires_at) > Date.now() + 59 * 86_400_000);
    // An expired one is gone at the daily clean-up
    db.db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(twoDaysAgo, hash);
    assert.equal((await call('GET', '/api/profiles', { cookie })).statusCode, 401);
    assert.ok(db.pruneSessions() >= 1);
  });
});

describe('people and what they may do', () => {
  let memberCookie = '';

  it('an admin adds people; a member without a PIN gets in with the household\'s password only', async () => {
    const r = await call('POST', '/api/users', { body: { name: 'Sam Prova', role: 'member' }, cookie: adminCookie });
    assert.equal(r.statusCode, 200);
    member = r.json<PersonDetail>();
    assert.deepEqual({ ...member, id: '' }, { id: '', name: 'Sam Prova', role: 'member', hasPin: false, profileIds: [] });
    const from = newDevice();
    const s = await call('POST', '/api/auth/sign-in', { body: { userId: member.id, password: 'casa-di-prova' }, from });
    assert.equal(s.statusCode, 200);
    memberCookie = cookieOf(s);
    // Two people with one name would look the same on «Chi sei?»
    assert.equal((await call('POST', '/api/users', { body: { name: 'sam prova', role: 'member' }, cookie: adminCookie })).statusCode, 409);
    assert.equal((await call('PUT', `/api/users/${member.id}`, { body: { name: 'Alex Prova' }, cookie: adminCookie })).statusCode, 409);
    assert.equal((await call('PUT', `/api/users/${member.id}`, { body: { name: 'Sam Prova' }, cookie: adminCookie })).statusCode, 200);
  });

  it('keeps members out of Impostazioni, models, searches and «Persone»', async () => {
    for (const [method, url] of [
      ['GET', '/api/settings'], ['PUT', '/api/settings'], ['GET', '/api/models'], ['POST', '/api/models/download'], ['POST', '/api/poll'],
      ['GET', '/api/companies/refresh'], ['GET', '/api/users'], ['PUT', `/api/users/${admin.id}`], ['PUT', '/api/profiles/aaa000000001/owner'],
      ['GET', '/api/household-ai'], ['PUT', '/api/household-ai'], ['DELETE', '/api/household-ai/deepseek'],
      ['PUT', '/api/household-ai/profiles/aaa000000001'],
    ] as [Method, string][]) {
      const r = await call(method, url, { cookie: memberCookie, body: method === 'GET' ? undefined : {} });
      assert.equal(r.statusCode, 403, `${method} ${url}`);
    }
    assert.equal((await call('GET', '/api/profiles', { cookie: memberCookie })).statusCode, 200);
  });

  it('gives a profile made by a person to them, and lets an admin give it to someone else', async () => {
    const r = await call('POST', '/api/profiles', { body: { name: 'Sam Prova', town: 'Rho', queries: ['commesso'] }, cookie: memberCookie });
    assert.equal(r.statusCode, 200);
    const id = r.json<Profile>().id;
    assert.equal(db.ownerOf(id), member.id);
    const moved = await call('PUT', `/api/profiles/${id}/owner`, { body: { userId: admin.id }, cookie: adminCookie });
    assert.equal(moved.statusCode, 200);
    const { people } = (await call('GET', '/api/users', { cookie: adminCookie })).json<Household>();
    assert.ok(people.find((p) => p.id === admin.id)!.profileIds.includes(id));
  });

  it('keeps on a profile only the CVs it already has: another person\'s file can\'t be named in it', async () => {
    const own = 'cv/aaa000000002/mio.txt';
    const theirs = 'cv/aaa000000001/altrui.txt';
    for (const file of [own, theirs]) {
      mkdirSync(dirname(resolve(config.privateDir, file)), { recursive: true });
      writeFileSync(resolve(config.privateDir, file), 'Ha la patente B e il diploma.');
    }
    const mine = profile('aaa000000002');
    db.setOwner(mine.id, member.id);
    const put = (cvFiles: string[]) => call('PUT', `/api/profiles/${mine.id}`, { body: { ...mine, cvFiles }, cookie: memberCookie });
    const found = async () => (await call('GET', `/api/profiles/${mine.id}/has-from-cv`, { cookie: memberCookie })).json<{ found: string[] }>().found;

    assert.deepEqual((await put([theirs])).json<Profile>().cvFiles, []);
    assert.deepEqual(await found(), []);
    // Its own stay, and can be taken off
    saveProfile({ ...mine, cvFiles: [own] });
    assert.deepEqual((await put([own, theirs])).json<Profile>().cvFiles, [own]);
    assert.notDeepEqual(await found(), []);
    assert.deepEqual((await put([])).json<Profile>().cvFiles, []);
  });

  it('takes no picture from another profile\'s folder, not even for a list saved with one (#337)', async () => {
    const pdf = makePicturePdf([{ width: 134, height: 142, paint: likeAPhoto }]);
    for (const id of ['aaa000000001', 'aaa000000002']) writeFileSync(resolve(config.privateDir, 'cv', id, 'cv.pdf'), pdf);
    const fromCv = async (file: string) => {
      saveProfile({ ...profile('aaa000000002'), cvFiles: [file] });
      return (await call('GET', '/api/profiles/aaa000000002/photo?cv=1', { cookie: memberCookie })).json<{ fromCv: unknown[] }>().fromCv.length;
    };
    assert.equal(await fromCv('cv/aaa000000002/cv.pdf'), 1);
    assert.equal(await fromCv('cv/aaa000000001/cv.pdf'), 0);
    profile('aaa000000002');
  });

  it('shows the photos before anyone signs in only on this computer, and to a person only their first profile\'s (#337)', async () => {
    const [first, second] = ['aaa000000002', 'aaa000000003'];
    profile(second);
    db.setOwner(second, member.id);
    const before = async (from?: string) => (await call('GET', '/api/auth', { from })).json<AuthState>().people;
    const mine = async () => (await call('GET', '/api/auth', { cookie: memberCookie })).json<AuthState>().user!;
    const names = (list: Person[] | null) => list?.filter((p) => 'photo' in p).map((p) => p.name);

    // A second profile can be a relative's: its photo is not theirs
    db.savePhoto(second, JPEG);
    assert.deepEqual(names(await before()), []);
    assert.deepEqual([(await mine()).profileId, (await mine()).photo], [first, null]);

    db.savePhoto(first, JPEG);
    const photo = db.photoOf(first)!;
    assert.deepEqual(names(await before()), [member.name]);
    assert.equal((await mine()).photo, photo);
    // An admin's is their own, never the member's
    const boss = (await call('GET', '/api/auth', { cookie: adminCookie })).json<AuthState>().user!;
    assert.deepEqual([boss.profileId, boss.photo], ['aaa000000001', null]);

    // Another device: nothing, then names alone after the household's password
    const lan = newDevice();
    assert.equal(await before(lan), null);
    const people = (await call('POST', '/api/auth/people', { body: { password: 'casa-di-prova' }, from: lan })).json<Person[]>();
    assert.deepEqual(people.map((p) => Object.keys(p).sort()), people.map(() => ['hasPin', 'id', 'name', 'role']));
    assert.deepEqual(names((await call('POST', '/api/auth/people', { body: { password: '' } })).json<Person[]>()), [member.name]);
    assert.equal((await call('GET', '/api/users', { cookie: adminCookie })).body.includes('data:image'), false);

    db.dropPhoto(first);
    db.deleteProfileData(second);
    db.forgetProfileRows(db.db, second);
    assert.equal(db.photoOf(second), null);
  });

  it('puts a profile back on the AI on this computer when it changes hands, not when it stays', async () => {
    const r = await call('POST', '/api/profiles', { body: { name: 'Noa Prova', town: 'Rho', queries: ['commesso'] }, cookie: memberCookie });
    const id = r.json<Profile>().id;
    db.saveProfileAi(id, 'anthropic', 'claude-haiku-5-5', { sealed: 'v1.a.b.c', hint: '…Wxyz' });
    const same = await call('PUT', `/api/profiles/${id}/owner`, { body: { userId: member.id }, cookie: adminCookie });
    assert.deepEqual(same.json(), { ok: true });
    assert.ok(db.profileAiRow(id));
    // The key was the member's, paid with their credit: it doesn't pass to the admin with the profile
    const moved = await call('PUT', `/api/profiles/${id}/owner`, { body: { userId: admin.id }, cookie: adminCookie });
    assert.deepEqual(moved.json(), { ok: true, aiOff: 'own' });
    assert.equal(db.profileAiRow(id), undefined);
    // With the household's key: the choice was the previous person's, for this CV. The leave to use it stays.
    db.setHouseholdGrant(id, true);
    db.saveProfileAi(id, 'anthropic', 'claude-haiku-5-5', 'household');
    const back = await call('PUT', `/api/profiles/${id}/owner`, { body: { userId: member.id }, cookie: adminCookie });
    assert.deepEqual(back.json(), { ok: true, aiOff: 'household' });
    assert.equal(db.profileAiRow(id), undefined);
    assert.equal(db.householdGranted(id), true);
  });

  it('puts the profiles of a person removed back on the AI on this computer', async () => {
    const ivo = (await call('POST', '/api/users', { body: { name: 'Ivo Prova', role: 'member' }, cookie: adminCookie })).json<Person>();
    const id = (await call('POST', '/api/profiles', { body: { name: 'Ivo Prova', town: 'Rho', queries: ['commesso'] }, cookie: adminCookie }))
      .json<Profile>().id;
    await call('PUT', `/api/profiles/${id}/owner`, { body: { userId: ivo.id }, cookie: adminCookie });
    db.saveProfileAi(id, 'anthropic', 'claude-haiku-5-5', { sealed: 'v1.a.b.c', hint: '…Wxyz' });
    assert.equal((await call('DELETE', `/api/users/${ivo.id}`, { cookie: adminCookie })).statusCode, 200);
    assert.equal(db.ownerOf(id), null);
    assert.equal(db.profileAiRow(id), undefined);
  });

  it('refuses an admin without a PIN from another device (the household\'s password alone would open Impostazioni)', async () => {
    const r = await call('POST', '/api/users', { body: { name: 'Eli Prova', role: 'admin' }, cookie: adminCookie });
    const other = r.json<PersonDetail>();
    const lan = await call('POST', '/api/auth/sign-in', { body: { userId: other.id, password: 'casa-di-prova' }, from: newDevice() });
    assert.equal(lan.statusCode, 403);
    assert.equal((await call('POST', '/api/auth/sign-in', { body: { userId: other.id } })).statusCode, 200);
    assert.equal((await call('DELETE', `/api/users/${other.id}`, { cookie: adminCookie })).statusCode, 200);
  });

  it('a new PIN signs the person out of their other devices, not this one', async () => {
    const second = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: member.id } }));
    const r = await call('PUT', '/api/auth/pin', { body: { pin: '1357' }, cookie: second });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json<Person>().hasPin, true);
    assert.equal((await call('GET', '/api/profiles', { cookie: memberCookie })).statusCode, 401);
    assert.equal((await call('GET', '/api/profiles', { cookie: second })).statusCode, 200);
    // Changing it again needs the current one
    const wrong = await call('PUT', '/api/auth/pin', { body: { current: '0000', pin: null }, cookie: second });
    assert.equal(wrong.statusCode, 401);
    assert.equal((await call('PUT', '/api/auth/pin', { body: { current: '1357', pin: null }, cookie: second })).json<Person>().hasPin, false);
  });

  it('keeps one admin at least, and takes a forgotten PIN away', async () => {
    assert.equal((await call('PUT', `/api/users/${admin.id}`, { body: { role: 'member' }, cookie: adminCookie })).statusCode, 409);
    assert.equal((await call('DELETE', `/api/users/${admin.id}`, { cookie: adminCookie })).statusCode, 409);
    await call('PUT', '/api/auth/pin', { body: { pin: '9999' }, cookie: cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: member.id } })) });
    const cleared = await call('PUT', `/api/users/${member.id}`, { body: { clearPin: true }, cookie: adminCookie });
    assert.equal(cleared.json<PersonDetail>().hasPin, false);
  });

  it('a removed person\'s sessions end and their profiles become nobody\'s', async () => {
    const cookie = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: member.id } }));
    const mine = (await call('POST', '/api/profiles', { body: { name: 'Sam Prova', town: 'Rho', queries: ['barista'] }, cookie })).json<Profile>();
    assert.equal((await call('DELETE', `/api/users/${member.id}`, { cookie: adminCookie })).statusCode, 200);
    assert.equal((await call('GET', '/api/profiles', { cookie })).statusCode, 401);
    assert.equal(db.ownerOf(mine.id), null);
  });
});

describe('the gate decides on the route a request reaches, not on how its address is written', () => {
  it('lets no encoded /api address through without a session, nor a member into an admin route', async () => {
    const from = newDevice();
    for (const url of ['/%61pi/users', '/%61pi/profiles', '/%61pi/status', '/api/%70rofiles', '/api/profiles#x']) {
      const r = await call('GET', url, { from });
      assert.equal(r.statusCode, 401, url);
      assert.equal(r.json<{ signIn?: boolean }>().signIn, true, url);
    }
    const intruder = await call('POST', '/%61pi/users', { body: { name: 'Intruso', role: 'admin' }, from });
    assert.equal(intruder.statusCode, 401);
    assert.ok(!db.people().some((p) => p.name === 'Intruso'));

    const added = (await call('POST', '/api/users', { body: { name: 'Dani Prova', role: 'member' }, cookie: adminCookie })).json<Person>();
    const cookie = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: added.id } }));
    for (const [method, url] of [
      ['GET', '/api/%73ettings'], ['GET', '/api/settings#x'], ['GET', '/api/settings?x=1'], ['GET', '/api/model%73'],
      ['PUT', `/api/user%73/${added.id}`],
    ] as [Method, string][]) {
      const r = await call(method, url, { cookie, body: method === 'GET' ? undefined : { role: 'admin' } });
      assert.equal(r.statusCode, 403, `${method} ${url}`);
    }
    assert.equal(db.person(added.id)!.role, 'member');
    assert.equal((await call('DELETE', `/api/users/${added.id}`, { cookie: adminCookie })).statusCode, 200);
  });

  it('keeps the page and its files public: they hold only the sign-in screen', async () => {
    const r = await call('GET', '/icon.svg', { from: newDevice() });
    assert.notEqual(r.statusCode, 401);
  });
});

describe('what the review of the first version found', () => {
  it('signs out of other devices someone made admin without a PIN', async () => {
    const dani = (await call('POST', '/api/users', { body: { name: 'Dani Prova', role: 'member' }, cookie: adminCookie })).json<Person>();
    const from = newDevice();
    const phone = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: dani.id, password: 'casa-di-prova' }, from }));
    assert.equal((await call('GET', '/api/profiles', { cookie: phone, from })).statusCode, 200);
    await call('PUT', `/api/users/${dani.id}`, { body: { role: 'admin' }, cookie: adminCookie });
    assert.equal((await call('GET', '/api/settings', { cookie: phone, from })).statusCode, 401);
    assert.equal((await call('GET', '/api/auth', { cookie: phone, from })).json<AuthState>().user, null);
    // On this computer the same person is in
    const here = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: dani.id } }));
    assert.equal((await call('GET', '/api/settings', { cookie: here })).statusCode, 200);
    assert.equal((await call('DELETE', `/api/users/${dani.id}`, { cookie: adminCookie })).statusCode, 200);
  });

  it('lets an admin remove their PIN only from this computer', async () => {
    const from = newDevice();
    const phone = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468', password: 'casa-di-prova' }, from }));
    const r = await call('PUT', '/api/auth/pin', { body: { current: '2468', pin: null }, cookie: phone, from });
    assert.equal(r.statusCode, 403);
    assert.equal(db.person(admin.id)!.hasPin, true);
  });

  it('signs out the devices of someone whose PIN an admin took away', async () => {
    const eli = (await call('POST', '/api/users', { body: { name: 'Eli Prova', role: 'member' }, cookie: adminCookie })).json<Person>();
    const first = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: eli.id } }));
    await call('PUT', '/api/auth/pin', { body: { pin: '1357' }, cookie: first });
    const from = newDevice();
    const phone = cookieOf(await call('POST', '/api/auth/sign-in', { body: { userId: eli.id, pin: '1357', password: 'casa-di-prova' }, from }));
    assert.equal((await call('GET', '/api/profiles', { cookie: phone, from })).statusCode, 200);
    await call('PUT', `/api/users/${eli.id}`, { body: { clearPin: true }, cookie: adminCookie });
    assert.equal((await call('GET', '/api/profiles', { cookie: phone, from })).statusCode, 401);
    assert.equal((await call('DELETE', `/api/users/${eli.id}`, { cookie: adminCookie })).statusCode, 200);
  });

  // Last: it locks the admin out of other devices for a while
  it('can\'t lock a person out of this computer with wrong PINs from other devices', async () => {
    for (let device = 0; device < 2; device++) {
      const from = newDevice();
      for (let i = 0; i < 5; i++) {
        await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '0000', password: 'casa-di-prova' }, from });
      }
    }
    const elsewhere = await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468', password: 'casa-di-prova' }, from: newDevice() });
    assert.equal(elsewhere.statusCode, 429);
    assert.equal((await call('POST', '/api/auth/sign-in', { body: { userId: admin.id, pin: '2468' } })).statusCode, 200);
  });
});
