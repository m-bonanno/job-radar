import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, describe, it } from 'node:test';
import { checkCoords, homeMoveText, homePrecisionNote, parseCoords } from '../../../shared/rules.ts';
import type { Profile } from '../../../shared/types.ts';

// The home's exact point: how precise the address lookup was, and a point the person places themselves. Invented
// places and coordinates only. No request leaves: fetch fails, so a new address can't be looked up (what was asked
// is kept in `asked`).
const realFetch = globalThis.fetch;
const asked: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  asked.push(String(url));
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const { locateHome, pinHome, precisionOf } = await import('../src/geo.ts');
const { validateProfile } = await import('../src/profiles.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body !== undefined && { payload: body as object }),
});

describe('coordinates pasted for the home', () => {
  it('reads them as a maps app copies them, with spaces, or inside a maps link', () => {
    assert.deepEqual(parseCoords('45.4642, 9.1900'), { lat: 45.4642, lon: 9.19 });
    assert.deepEqual(parseCoords(' 45.4642 9.19 '), { lat: 45.4642, lon: 9.19 });
    assert.deepEqual(parseCoords('https://www.google.com/maps/@45.4642,9.19,17z'), { lat: 45.4642, lon: 9.19 });
    assert.deepEqual(parseCoords('https://www.google.com/maps/search/?api=1&query=45.4642%2C9.19'), { lat: 45.4642, lon: 9.19 });
  });

  it('explains a wrong format, swapped numbers and a point outside Italy', () => {
    assert.match(parseCoords('via Roma 1') as string, /punto per i decimali/);
    assert.match(parseCoords('45,4642 9,1900') as string, /punto per i decimali/);
    assert.match(parseCoords('9.1900, 45.4642') as string, /invertite/);
    assert.match(parseCoords('48.8566, 2.3522') as string, /non è in Italia/);
    assert.match(checkCoords(Number.NaN, 9) as string, /mancanti/);
  });
});

describe('how precise the address lookup was', () => {
  it('tells a house from a street and from a wider area', () => {
    assert.equal(precisionOf({ place_rank: 30, addresstype: 'place' }), 'house');
    assert.equal(precisionOf({ place_rank: 30, addresstype: 'building' }), 'house');
    assert.equal(precisionOf({ place_rank: 26, addresstype: 'road' }), 'street');
    assert.equal(precisionOf({ place_rank: 27 }), 'street');
    assert.equal(precisionOf({ place_rank: 16, addresstype: 'suburb' }), 'area');
    assert.equal(precisionOf({}), 'area');
  });

  it('warns under the address only when the lookup missed the house and the point is not the person\'s', () => {
    assert.equal(homePrecisionNote({ precision: 'house' }), null);
    assert.equal(homePrecisionNote(undefined), null);
    assert.equal(homePrecisionNote({}), null);
    assert.match(homePrecisionNote({ precision: 'street' })!, /solo la via/);
    assert.match(homePrecisionNote({ precision: 'area' })!, /solo la zona/);
    assert.equal(homePrecisionNote({ precision: 'street', pinned: true }), null);
    // Found before the precision was kept: maybe only the street (#110)
    assert.match(homePrecisionNote({ lat: 45, precision: undefined })!, /Non si sa/);
    assert.equal(homePrecisionNote({ lat: 45, pinned: true }), null);
  });

  it('says how far the point moved, in metres or km', () => {
    assert.equal(homeMoveText(null), null);
    assert.equal(homeMoveText(4), null);
    assert.equal(homeMoveText(214), 'Il punto si è spostato di 210 m.');
    assert.equal(homeMoveText(1340), 'Il punto si è spostato di 1,3 km.');
  });
});

describe('a point the person places themselves', () => {
  const profile = (home: Profile['home']) => ({ id: 'p', home }) as unknown as Profile;

  it('replaces the lookup\'s point and says how far it moved', () => {
    const p = profile({ address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04, found: 'Via Roma, Rho', precision: 'street' });
    const moved = pinHome(p, { lat: 45.53 + 0.2 / 111.2, lon: 9.04 });
    assert.equal(moved, 200);
    assert.deepEqual(p.home, { address: 'Via Roma 1, Rho', lat: 45.53 + 0.2 / 111.2, lon: 9.04, pinned: true });
    assert.equal(pinHome(profile({ address: 'Via Roma 1, Rho' }), { lat: 45.5, lon: 9 }), null);
  });

  it('is kept while the address stays the same, and dropped for a new address', async () => {
    const before = profile({ address: 'Via Roma 1, Rho', lat: 45.531, lon: 9.041, pinned: true });
    const same = profile({ address: 'Via Roma 1, Rho', lat: 1, lon: 1 });
    assert.equal(await locateHome(same, before), undefined);
    assert.deepEqual(same.home, { address: 'Via Roma 1, Rho', lat: 45.531, lon: 9.041, pinned: true });
    const moved = profile({ address: 'Via Milano 5, Rho', pinned: true });
    await locateHome(moved, before);
    assert.equal(moved.home?.pinned, undefined);
    assert.equal(moved.home?.lat, undefined);
  });

  it('survives saving and loading the profile', () => {
    const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as object;
    const p = validateProfile({
      ...example, home: { address: 'Via Roma 1, Rho', lat: 45.531, lon: 9.041, precision: 'street', pinned: true },
    }, 'p');
    assert.notEqual(typeof p, 'string', String(p));
    assert.deepEqual((p as Profile).home, { address: 'Via Roma 1, Rho', lat: 45.531, lon: 9.041, precision: 'street', pinned: true });
  });
});

describe('PUT /api/profiles/:id/home-point', () => {
  it('needs a point in Italy, and then keeps it through the profile\'s saves', async () => {
    const created = await call('POST', '/api/profiles', { name: 'Sam Prova', town: 'Rho', queries: ['segretario'] });
    assert.equal(created.statusCode, 200);
    const profile = created.json<Profile>();

    // The lookup can't run here: the address is saved without a point
    const withHome = await call('PUT', `/api/profiles/${profile.id}`, { ...profile, home: { address: 'Via Roma 1, Rho' } });
    assert.equal(withHome.statusCode, 200);
    const saved = withHome.json<Profile>();
    assert.equal(saved.home?.lat, undefined);

    const swapped = await call('PUT', `/api/profiles/${profile.id}/home-point`, { lat: 9.04, lon: 45.53 });
    assert.equal(swapped.statusCode, 400);
    assert.match(swapped.json<{ error: string }>().error, /invertite/);

    const pinned = await call('PUT', `/api/profiles/${profile.id}/home-point`, { lat: 45.53, lon: 9.04 });
    assert.equal(pinned.statusCode, 200);
    const reply = pinned.json<{ profile: Profile; movedMeters: number | null }>();
    assert.equal(reply.movedMeters, null);
    assert.deepEqual(reply.profile.home, { address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04, pinned: true });

    // Saving the profile again with the same address keeps the point; the client can't move it that way
    const again = await call('PUT', `/api/profiles/${profile.id}`, { ...reply.profile, home: { address: 'Via Roma 1, Rho', lat: 1, lon: 1 } });
    assert.equal(again.statusCode, 200);
    assert.deepEqual(again.json<Profile>().home, { address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04, pinned: true });
  });
});

describe('the home from its coordinates alone (#286)', () => {
  const homeOf = async (id: string) => (await call('GET', '/api/profiles')).json<Profile[]>().find((p) => p.id === id)?.home;

  it('needs no address, keeps the point as it is and asks OpenStreetMap nothing', async () => {
    const { id } = (await call('POST', '/api/profiles', { name: 'Robin Prova', town: 'Rho', queries: ['segretario'] })).json<Profile>();
    const put = (body: object) => call('PUT', `/api/profiles/${id}/home-point`, body);
    const before = asked.length;

    const alone = await put({ lat: 45.531234, lon: 9.041 });
    assert.equal(alone.statusCode, 200);
    // With no address the coordinates stand for it
    assert.deepEqual(await homeOf(id), { address: '45.53123, 9.04100', lat: 45.531234, lon: 9.041, pinned: true });

    // Moved: the coordinates that stand for the address follow
    await put({ lat: 45.54, lon: 9.05 });
    assert.deepEqual(await homeOf(id), { address: '45.54000, 9.05000', lat: 45.54, lon: 9.05, pinned: true });

    // An address given with the point is saved, not looked up
    await put({ lat: 45.55, lon: 9.06, address: ' Via Nuova 3, Rho ' });
    assert.deepEqual(await homeOf(id), { address: 'Via Nuova 3, Rho', lat: 45.55, lon: 9.06, pinned: true });
    assert.equal((await put({ lat: 45.55, lon: 9.06, address: 'x'.repeat(201) })).statusCode, 400);
    assert.equal((await put({ lat: 45.55, lon: 9.06, address: 5 })).statusCode, 400);

    // Coordinates typed as the address in Profilo are the point too
    const profile = (await call('GET', '/api/profiles')).json<Profile[]>().find((p) => p.id === id)!;
    const typed = await call('PUT', `/api/profiles/${id}`, { ...profile, home: { address: '45.56, 9.07' } });
    assert.equal(typed.statusCode, 200);
    assert.deepEqual(await homeOf(id), { address: '45.56000, 9.07000', lat: 45.56, lon: 9.07, pinned: true });

    assert.deepEqual(asked.slice(before).filter((url) => /nominatim|openstreetmap/.test(url) && /Nuova|45\.|9\.0/.test(url)), []);
  });
});

describe('the home address on later saves (#253)', () => {
  it('is looked up when new, and not again while it stays the same, placed or not', async () => {
    const created = await call('POST', '/api/profiles', { name: 'Ale Prova', town: 'Rho', queries: ['segretario'] });
    assert.equal(created.statusCode, 200);
    const lookups = () => asked.filter((url) => url.includes('Inventata')).length;

    const first = await call('PUT', `/api/profiles/${created.json<Profile>().id}`, {
      ...created.json<Profile>(), home: { address: 'Via Inventata 9, Rho' },
    });
    assert.equal(first.statusCode, 200);
    const { searchStarted: _s, skipped: _k, homeWarning, ...saved } = first.json<Profile & {
      searchStarted: boolean; skipped: string[]; homeWarning?: string;
    }>();
    assert.ok(homeWarning, 'the lookup failed here, and says so');
    assert.equal(saved.home?.lat, undefined);
    const tried = lookups();
    assert.ok(tried > 0, 'a new address is looked up');

    // A change that saves at once («Scollega», «Impara dai tuoi voti») sends the address as it was: nothing leaves
    const again = await call('PUT', `/api/profiles/${saved.id}`, { ...saved, relearnEvery: 5 });
    assert.equal(again.statusCode, 200);
    assert.equal(again.json<Profile>().relearnEvery, 5);
    assert.deepEqual(again.json<Profile>().home, { address: 'Via Inventata 9, Rho' });
    assert.equal(again.json<{ homeWarning?: string }>().homeWarning, undefined);
    assert.equal(lookups(), tried);
  });
});
