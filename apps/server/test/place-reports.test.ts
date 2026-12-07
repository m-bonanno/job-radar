import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { PlaceCheck, Profile } from '../../../shared/types.ts';

// «Posizione sbagliata?» and Stato's distances (#110), through the real app on the scratch folders of test/setup.ts.
// Invented places and coordinates only; no request leaves (fetch fails).
process.env.PORT = '4317';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;

const db = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { getProfile, saveProfile } = await import('../src/profiles.ts');
const { LOOKUP_VERSION } = await import('../src/company.ts');
const { homePoint, placeNumbers } = await import('../src/placeReports.ts');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
});

const call = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body !== undefined && { payload: body as object }),
});

// Home, and places north of it (1 km ≈ 1/111.2 degrees)
const home = { lat: 45.53, lon: 9.04 };
const north = (km: number) => ({ lat: home.lat + km / 111.2, lon: home.lon });
let profile: Profile;

/** A scored posting of the profile (score 80 unless said), with its distance and bus minutes */
function posting(id: string, o: {
  score?: number; location?: string; distance?: [number, boolean]; bus?: [number, boolean]; state?: 'hidden' | 'expired';
} = {}): string {
  const { row } = db.upsertJob({
    source: 'freehire', sourceId: id, title: `Impiegato/a ${id}`, company: `Ditta ${id}`, location: o.location ?? 'Borgo Prova (MI)',
    url: `https://example.com/${id}`,
  });
  db.createMatch(row.id, profile.id, 'impiegato', null);
  db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, user_state = ? WHERE job_id = ? AND profile_id = ?`)
    .run(o.score ?? 80, o.state ?? 'new', row.id, profile.id);
  if (o.distance) db.setDistance(row.id, profile.id, o.distance[0], o.distance[1]);
  if (o.bus) db.setBusMinutes(row.id, profile.id, o.bus[0], 'k', o.bus[1]);
  return row.id;
}

/** The company of a posting found on the map, at a point */
function onMap(jobId: string, at: { lat: number; lon: number }, address: string) {
  const key = `${jobId}|borgo prova`;
  db.saveCompany({ key, found: 1, osm_name: null, osm_type: null, address, ...at }, LOOKUP_VERSION);
  db.setJobCompanyKey(jobId, key);
}

const ids: Record<string, string> = {};

before(async () => {
  const r = await call('POST', '/api/profiles', { name: 'Alex Prova', town: 'Borgo Prova', queries: ['impiegato'] });
  const made = getProfile(r.json<Profile>().id)!;
  // The home placed by a lookup that found only the street (set here: no lookup in tests)
  made.home = { address: 'Via Prova 1, Borgo Prova', ...home, precision: 'street' };
  saveProfile(made);
  profile = getProfile(made.id)!;

  ids.company = posting('company', { distance: [2, true], bus: [20, false] });
  onMap(ids.company, north(2), 'Via Alta 3, Borgo Prova');
  ids.posting = posting('posting', { distance: [1, true], bus: [40, false] });
  db.setPostingAddress(ids.posting, 'Via Bassa 7', north(1));
  ids.place = posting('place', { distance: [3, false] });
  db.setJobPlace(ids.place, { name: 'Villa Prova', ...north(3) });
  ids.town = posting('town', { location: 'Altrove (MI)', distance: [12, false], bus: [75, false] });
  // The town's centre, as the lookup that measured its distance cached it
  db.savePlace(db.normalize('Altrove (MI)'), north(12));
  ids.manual = posting('manual', { distance: [0.5, true], bus: [7, true] });
  db.setManualWorkplace(ids.manual, profile.id, 'Via Giusta 1', north(0.5));
  ids.none = posting('none');
  // The centre of the home's own town, 1 km away: the card shows no km for it
  ids.own = posting('own', { distance: [1, false] });
  ids.remote = posting('remote', { location: 'Da remoto' });
  posting('hidden', { distance: [1, true], state: 'hidden' });
  posting('expired', { distance: [1, true], state: 'expired' });
  posting('low', { score: 30, distance: [1, true] });
});

describe("Stato's distances", () => {
  it('count the scored postings from 50 not hidden or expired as their cards show them: no km, «circa», where the workplace is', () => {
    const n = placeNumbers(profile, false);
    assert.equal(n.home, 'street');
    // No km: one never measured, and one to the centre of the home's own town near home
    assert.deepEqual([n.total, n.remote, n.noDistance, n.approximate], [7, 1, 2, 2]);
    assert.deepEqual(n.bySource, { manual: 1, company: 1, posting: 1, site: 0, branch: 0, place: 1, town: 3 });
    // No timetables: nothing said about the bus
    assert.equal(n.bus, null);
  });

  it('count the bus times missing, slower than walking and over an hour, where the card shows a distance', () => {
    // 1 km takes 18 minutes on foot (× 1.3, at 4.5 km/h): 40 by bus is slower; 7 minutes on foot is walking already
    assert.deepEqual(placeNumbers(profile, true).bus, { expected: 5, missing: 1, slowerThanWalking: 1, overAnHour: 1 });
    // A profile that doesn't go by bus
    assert.equal(placeNumbers({ ...profile, travel: { modes: ['car'] } } as Profile, true).bus, null);
  });

  it('say why a posting has only its town: the employer, the text not read yet, the job sources (#110)', () => {
    // The fixtures: three town-only postings the company check never gave an employer key (as for a company read as
    // publishing for an unnamed client), their text not read for an address
    assert.deepEqual(placeNumbers(profile, false).townWhy,
      { noEmployer: 0, forClient: 3, notChecked: 0, notOnMap: 0, other: 0, textUnread: 3, sources: { freehire: 3 } });
    // A staffing agency, and an employer looked up and not found, whose text the AI has read
    const agency = posting('agency', { location: 'Altrove (MI)', distance: [12, false] });
    db.db.prepare('UPDATE jobs SET company = ? WHERE id = ?').run('Adecco Italia S.p.A.', agency);
    const missing = posting('missing', { location: 'Altrove (MI)', distance: [12, false] });
    db.saveCompany({ key: 'missing|borgo prova', found: 0, osm_name: null, osm_type: null, address: null, lat: null, lon: null }, LOOKUP_VERSION);
    db.setJobCompanyKey(missing, 'missing|borgo prova');
    db.setPostingAddress(missing, null, null);
    // An employer with its key, not looked up on the map yet
    const waiting = posting('waiting', { location: 'Altrove (MI)', distance: [12, false] });
    db.setJobCompanyKey(waiting, 'waiting|borgo prova');
    const why = placeNumbers(profile, false).townWhy;
    assert.deepEqual([why.noEmployer, why.forClient, why.notChecked, why.notOnMap, why.textUnread], [1, 3, 1, 1, 5]);
    // A profile without AI: no text waits for it
    assert.equal(placeNumbers(profile, false, false).townWhy.textUnread, 0);
    db.db.prepare('DELETE FROM matches WHERE job_id IN (?, ?, ?)').run(agency, missing, waiting);
  });

  it('say how the home was placed', () => {
    assert.equal(homePoint({ ...profile, home: { ...profile.home!, pinned: true } }), 'pinned');
    assert.equal(homePoint({ ...profile, home: { address: 'Via Prova 1', lat: 45, lon: 9 } }), 'unknown');
    assert.equal(homePoint({ ...profile, home: undefined }), 'none');
  });
});

describe('«Posizione sbagliata?»', () => {
  const report = (jobId: string, body: unknown) => call('POST', `/api/matches/${profile.id}/${encodeURIComponent(jobId)}/place-report`, body);
  const check = async () => (await call('GET', '/api/place-reports')).json<PlaceCheck>();

  it('keeps what the app used: the workplace, its lookup, the km, the bus and how the home was placed', async () => {
    const r = await report(ids.company, { place: true, km: true, bus: false, address: ' Via Vera 2 ', note: 'È dall\'altra parte' });
    assert.equal(r.statusCode, 200);
    const [one] = (await check()).reports;
    assert.equal(one!.title, 'Impiegato/a company');
    assert.deepEqual(one!.wrong, { place: true, km: true, bus: false });
    assert.equal(one!.rightAddress, 'Via Vera 2');
    assert.equal(one!.note, 'È dall\'altra parte');
    assert.deepEqual(one!.used, {
      source: 'company', address: 'Via Alta 3, Borgo Prova', ...north(2), approximate: false, lookupVersion: LOOKUP_VERSION,
      distanceKm: 2, distancePrecise: true, busMinutes: 20, busWalk: false, homePoint: 'street',
    });
    // The report changes nothing: the address is saved by its own call
    assert.equal(db.getWorkplaceRow(ids.company, profile.id)!.work_lat, null);
  });

  it('tells the place a posting names from the town, and keeps no home position', async () => {
    await report(ids.place, { place: false, km: true, bus: false, address: '', note: '' });
    const placed = (await check()).reports.find((x) => x.title === 'Impiegato/a place')!;
    assert.equal(placed.used.source, 'place');
    assert.equal(placed.used.address, 'Villa Prova');
    assert.equal(placed.used.lookupVersion, null);
    assert.equal(placed.rightAddress, null);
    const columns = db.db.prepare('SELECT name FROM pragma_table_info(?)').all('place_reports').map((c) => String(c.name));
    assert.ok(!columns.some((c) => c.startsWith('home_') && c !== 'home_point'), 'no home position stored');
  });

  it('adds to an open report of the same job, keeping what the app used the first time', async () => {
    // The address given became the workplace meanwhile: a new report must not record it as what the app got wrong
    db.setManualWorkplace(ids.company, profile.id, 'Via Vera 2', north(2.2));
    assert.equal((await report(ids.company, { place: false, km: false, bus: true, address: '', note: '' })).statusCode, 200);
    const mine = (await check()).reports.filter((x) => x.title === 'Impiegato/a company');
    assert.equal(mine.length, 1);
    assert.deepEqual(mine[0]!.wrong, { place: true, km: true, bus: true });
    assert.equal(mine[0]!.used.source, 'company');
    assert.equal(mine[0]!.rightAddress, 'Via Vera 2');
    assert.equal(mine[0]!.note, 'È dall\'altra parte');
    await report(ids.company, { bus: true, address: 'Via Verissima 4', note: 'Anche il bus' });
    const again = (await check()).reports.find((x) => x.title === 'Impiegato/a company')!;
    assert.deepEqual([again.rightAddress, again.note], ['Via Verissima 4', 'Anche il bus']);
  });

  it('refuses a report that says nothing is wrong, an address that is not text, an unknown job', async () => {
    const none = await report(ids.company, { place: false, km: false, bus: false, address: '', note: '' });
    assert.equal(none.statusCode, 400);
    assert.equal((await report(ids.company, { place: true, address: 7 })).statusCode, 400);
    assert.equal((await report('freehire:nessuno', { place: true })).statusCode, 404);
  });

  it('cuts a long address or note to the limits', async () => {
    await report(ids.town, { place: true, address: 'V'.repeat(300), note: 'n'.repeat(900) });
    const town = (await check()).reports.find((x) => x.title === 'Impiegato/a town')!;
    assert.equal(town.rightAddress!.length, 200);
    assert.equal(town.note!.length, 500);
    assert.equal(town.used.source, 'town');
  });

  it('is closed once looked at, keeps the day it was closed, and a new report of the job is a new case', async () => {
    const before = await check();
    const id = before.reports.find((x) => x.title === 'Impiegato/a place')!.id;
    assert.equal((await call('PUT', `/api/place-reports/${id}`, { closed: true })).statusCode, 200);
    const after = await check();
    assert.equal(after.reports.length, before.reports.length - 1);
    assert.equal(after.closed, 1);
    const closedAt = () => db.db.prepare('SELECT closed_at FROM place_reports WHERE id = ?').get(id)!.closed_at;
    const first = closedAt();
    db.db.prepare("UPDATE place_reports SET closed_at = '2026-11-01T00:00:00.000Z' WHERE id = ?").run(id);
    await call('PUT', `/api/place-reports/${id}`, { closed: true });
    assert.equal(closedAt(), '2026-11-01T00:00:00.000Z');
    assert.ok(first);
    await report(ids.place, { place: true, address: '', note: '' });
    const now = await check();
    assert.equal(now.closed, 1);
    assert.ok(now.reports.some((x) => x.title === 'Impiegato/a place' && x.id !== id));
    assert.equal((await call('PUT', `/api/place-reports/${id}`, { closed: false })).statusCode, 400);
    assert.equal((await call('PUT', `/api/place-reports/${id}`, { closed: 'yes' })).statusCode, 400);
    assert.equal((await call('PUT', '/api/place-reports/999999', { closed: true })).statusCode, 404);
    assert.equal((await call('PUT', '/api/place-reports/abc', { closed: true })).statusCode, 404);
  });

  it('are forgotten 90 days after being looked at, and with a deleted profile', () => {
    db.db.prepare("UPDATE place_reports SET closed_at = '2026-01-01T00:00:00.000Z' WHERE closed_at IS NOT NULL").run();
    assert.equal(db.pruneOld().placeReports, 1);
    assert.ok(db.openPlaceReports([profile.id]).length > 0);
    db.forgetProfile(db.db, profile.id);
    assert.equal(db.openPlaceReports([profile.id]).length, 0);
  });
});
