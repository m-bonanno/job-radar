import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import type { ServerResponse } from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { Profile } from '../src/types.ts';

// The database and the profiles on a scratch folder: never the real ones
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
process.env.PRIVATE_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const { EACH_MAX, expiredTrips, geocodeWork, lookupJobTown, needsLookup, placesFor, recomputeDistances, resolveWorkplace, sitePending, storedDistance, tellChanged, updateBusMinutes } = await import('../src/workplace.ts');
const { nearKey } = await import('../src/areas.ts');
const { addClient } = await import('../src/events.ts');
const { branchSearchable, LOOKUP_VERSION, pickBranch, pickInTown } = await import('../src/company.ts');
const db = await import('../src/db.ts');
const { siteTriedLately } = await import('../src/company.ts');

const row = (r: Partial<Parameters<typeof needsLookup>[0]> = {}) => ({
  title: 'Segretario/a', location: 'Rho (MI)', company: 'Rossi srl', company_key: 'rossi srl|rho', score: 80, work_lat: null,
  posting_checked_at: '2026-12-01T10:00:00Z', posting_lat: null, company_lat: null, company_checked_at: null, company_lookup_v: null, place_name: null, branch_checked_at: null,
  branch_lookup_v: null, company_found: null, site_url: null, site_addresses: null, company_site_checked: null, company_site_lat: null, ...r,
});

describe('the background workplace loop', () => {
  it('looks up the posting once and the employer once', () => {
    assert.equal(needsLookup(row({ posting_checked_at: null })), true);
    assert.equal(needsLookup(row()), true);
    assert.equal(needsLookup(row({ company_checked_at: '2026-12-01T10:00:00Z', company_lookup_v: LOOKUP_VERSION })), false);
  });

  it('has nothing to look up for remote work, nor where the user typed the address', () => {
    assert.equal(needsLookup(row({ location: 'Da remoto', posting_checked_at: null })), false);
    assert.equal(needsLookup(row({ title: 'Segretario/a full remote', posting_checked_at: null })), false);
    assert.equal(needsLookup(row({ work_lat: 45.5, posting_checked_at: null })), false);
  });

  it('looks up again what was looked up the older way, and the branch near the place the posting names', () => {
    const checked = { company_checked_at: '2026-12-01T10:00:00Z' };
    assert.equal(needsLookup(row({ ...checked, company_lookup_v: LOOKUP_VERSION - 1 })), true);
    assert.equal(needsLookup(row({ ...checked, company_lookup_v: LOOKUP_VERSION })), false);
    const named = { ...checked, company_lookup_v: LOOKUP_VERSION, place_name: 'Santa Giulia' };
    assert.equal(needsLookup(row(named)), true);
    assert.equal(needsLookup(row({ ...named, branch_checked_at: '2026-12-01T10:00:00Z', branch_lookup_v: LOOKUP_VERSION })), false);
    // A name made only of a kind of business: no branch to look for
    assert.equal(needsLookup(row({ ...named, company: 'Pizzeria Italia' })), false);
  });

  it('has nothing left once its employer, or the address it writes, places it', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const checked = { company_checked_at: daysAgo(29), company_lookup_v: LOOKUP_VERSION, place_name: 'Santa Giulia' };
    assert.equal(needsLookup(row({ ...checked, company_lat: 45.5, posting_checked_at: null })), false);
    assert.equal(needsLookup(row({ ...checked, posting_lat: 45.5 })), false);
    // The employer counts more than the address, so it is looked up all the same
    assert.equal(needsLookup(row({ posting_lat: 45.5 })), true);
    assert.equal(needsLookup(row({ ...checked, company_lookup_v: LOOKUP_VERSION - 1, company_lat: 45.5 })), true);
    // The office an older release found for a staffing agency places nothing
    assert.equal(needsLookup(row({ ...checked, company: 'Adecco Italia', company_lat: 45.5, posting_checked_at: null })), true);
    // The employer may have moved
    assert.equal(needsLookup(row({ ...checked, company_checked_at: daysAgo(31), company_lat: 45.5 })), true);
  });

  it('looks for no branch once the website places the employer, nor for a posting published for another', () => {
    const named = { company_checked_at: '2026-12-01T10:00:00Z', company_lookup_v: LOOKUP_VERSION, company_found: 0, place_name: 'Santa Giulia' };
    assert.equal(needsLookup(row(named)), true);
    assert.equal(needsLookup(row({ ...named, company_site_lat: 45.5 })), false);
    // A chain's website names its head office
    assert.equal(needsLookup(row({ ...named, company_site_lat: 45.5, company_found: 1 })), true);
    assert.equal(needsLookup(row({ ...named, company: 'Portale Impieghi' })), false);
  });

  it('never waits for an employer without a name, or a staffing agency, to be on the map', () => {
    assert.equal(needsLookup(row({ company_key: null })), false);
    assert.equal(needsLookup(row({ company: 'Adecco Italia' })), false);
    assert.equal(needsLookup(row({ company: null, company_key: null })), false);
  });
});

describe("the address on the employer's website (#110)", () => {
  const checked = { company_checked_at: '2026-12-01T10:00:00Z', company_lookup_v: LOOKUP_VERSION };
  const addresses = JSON.stringify(['Via Roma 12, 20017 Rho']);
  it('is looked for once for an employer the map does not know, and again only when the site says otherwise', () => {
    assert.equal(sitePending(row({ ...checked, company_found: 0, site_url: 'https://rossi.it/', site_addresses: addresses })), true);
    assert.equal(needsLookup(row({ ...checked, company_found: 0, site_url: 'https://rossi.it/', site_addresses: addresses })), true);
    assert.equal(needsLookup(row({
      ...checked, company_found: 0, site_url: 'https://rossi.it/', site_addresses: addresses, company_site_checked: addresses,
    })), false);
    assert.equal(sitePending(row({ ...checked, company_found: 0, site_url: 'https://rossi.it/', site_addresses: '[]' })), false);
    // Read before its addresses were looked for: the website is read again once
    assert.equal(sitePending(row({ ...checked, company_found: 0, site_url: 'https://rossi.it/', site_addresses: null })), true);
  });
  it('is not looked for when the map places the employer, nor for a chain, an agency or no website', () => {
    assert.equal(sitePending(row({ ...checked, company_found: 1, site_url: 'https://rossi.it/', site_addresses: addresses })), false);
    assert.equal(sitePending(row({ ...checked, company_found: null, site_url: 'https://rossi.it/', site_addresses: addresses })), false);
    assert.equal(sitePending(row({ ...checked, company: 'Adecco Italia', company_found: 0, site_addresses: addresses })), false);
    assert.equal(sitePending(row({ ...checked, company_found: 0 })), false);
  });
});

describe("the employer's website", () => {
  it('is not read again for a while after it could not be read', () => {
    const now = Date.parse('2026-12-02T10:00:00Z');
    const info = { checkedAt: '2026-11-20T10:00:00Z', siteTried: { domain: 'rossi.it', at: '2026-11-25T10:00:00Z' } };
    assert.equal(siteTriedLately(info, 'rossi.it', now), true);
    assert.equal(siteTriedLately(info, 'rossi-srl.it', now), false);
    assert.equal(siteTriedLately(info, 'rossi.it', Date.parse('2027-01-30T10:00:00Z')), false);
    assert.equal(siteTriedLately({ checkedAt: info.checkedAt }, 'rossi.it', now), false);
  });
});

describe('the bus time to the centre of the home\'s own town', () => {
  // Invented coordinates: home, and the town centre about 1 km or 6.7 km away
  const home = { lat: 45.53, lon: 9.04 };
  const profile = { id: 'p', location: { searchWhere: 'Rho' }, home: { address: 'Via Roma 1, Rho', ...home } } as unknown as Profile;
  const centre = (km: number) => ({ address: null, source: 'area' as const, approximate: true, lat: home.lat + km / 111.2, lon: home.lon });
  const withBus = (id: string) => {
    const { row } = db.upsertJob({ source: 'freehire', sourceId: id, title: `Segretario/a ${id}`, company: 'Rossi srl', location: 'Rho (MI)', url: `https://example.com/${id}` });
    db.createMatch(row.id, 'p', 'q', null);
    db.setBusMinutes(row.id, 'p', 30, 'old');
    return db.getWorkplaceRow(row.id, 'p')!;
  };
  const minutes = (jobId: string) => db.getWorkplaceRow(jobId, 'p')!.bus_minutes;

  it('is dropped for a home near that centre: the job could be anywhere around it', () => {
    const row = withBus('bus-near');
    // The background loop collects the cards that changed, to tell the pages once
    const changed: string[] = [];
    updateBusMinutes(profile, row, centre(1), (jobId) => changed.push(jobId));
    assert.equal(minutes(row.job_id), null);
    assert.deepEqual(changed, [row.job_id]);
  });
  it('is kept for a home far from it, where the trip to the centre is the commute', () => {
    const row = withBus('bus-far');
    // (no timetables here: nothing is worked out again, and nothing is dropped)
    updateBusMinutes(profile, row, centre(6.7));
    assert.equal(minutes(row.job_id), 30);
  });
});

describe('the postings the background loop works on', () => {
  const posting = (id: string, score: number, company: { lat: number | null; v: number } | null) => {
    const { row } = db.upsertJob({ source: 'freehire', sourceId: id, title: `Commesso/a ${id}`, company: `Ditta ${id}`, location: 'Rho (MI)', url: `https://example.com/${id}` });
    db.createMatch(row.id, 'loop', 'q', null);
    db.db.prepare(`UPDATE matches SET status = 'scored', score = ? WHERE job_id = ? AND profile_id = 'loop'`).run(score, row.id);
    if (company) {
      const key = `ditta ${id}|rho`;
      db.saveCompany({ key, found: 1, osm_name: null, osm_type: null, address: null, lat: company.lat, lon: company.lat === null ? null : 9.04 }, company.v);
      db.setJobCompanyKey(row.id, key);
    }
    return row.id;
  };
  it('are the ones from score 50, and below it those whose precise distance may be wrong', () => {
    const good = posting('loop-good', 80, null);
    const low = posting('loop-low', 30, null);
    const stale = posting('loop-stale', 30, { lat: 45.52, v: LOOKUP_VERSION - 1 });
    const current = posting('loop-current', 30, { lat: 45.52, v: LOOKUP_VERSION });
    const unplaced = posting('loop-unplaced', 30, { lat: null, v: LOOKUP_VERSION - 1 });
    // A precise distance measured to a position the company's new lookup no longer gives (several sites)
    const orphan = posting('loop-orphan', 20, { lat: null, v: LOOKUP_VERSION });
    db.setDistance(orphan, 'loop', 0.8, true);
    const estimate = posting('loop-estimate', 20, { lat: null, v: LOOKUP_VERSION });
    db.setDistance(estimate, 'loop', 6.7, false);
    // Marked as no longer open: no itinerary for it
    const closed = posting('loop-closed', 90, null);
    db.setUserState(closed, 'loop', 'expired');
    const ids = db.workplaceCandidates('loop', 50, LOOKUP_VERSION).map((r) => r.job_id);
    assert.deepEqual(ids, [good, stale, orphan]);
    for (const id of [low, current, unplaced, estimate, closed]) assert.ok(!ids.includes(id));
  });
});

describe('the distance a restart, a new home or a score works out', () => {
  // Invented: home, a district 1.2 km north and the chain's shop there 0.3 km further
  const home = { lat: 45.53, lon: 9.04 };
  const profile = {
    id: 'stored', location: { searchWhere: 'Rho', radiusKm: 10 }, home: { address: 'Via Roma 1, Rho', ...home },
  } as unknown as Profile;
  it('is measured to the stored workplace, as on the card: here the shop near the place the posting names', async () => {
    const { row } = db.upsertJob({
      source: 'freehire', sourceId: 'stored-1', title: 'Commesso/a - punto vendita di Lucernate', company: 'Supermercati Alfa',
      location: 'Rho (MI)', url: 'https://example.com/stored-1',
    });
    db.createMatch(row.id, 'stored', 'q', null);
    db.setJobPlace(row.id, { name: 'Lucernate', lat: home.lat + 1.2 / 111.2, lon: home.lon });
    db.saveCompany({
      key: 'branch|supermercati alfa|lucernate|rho', found: 1, osm_name: 'Alfa', osm_type: 'supermarket', address: 'Alfa, Lucernate',
      lat: home.lat + 1.5 / 111.2, lon: home.lon,
    }, LOOKUP_VERSION);
    db.setJobBranchKey(row.id, 'branch|supermercati alfa|lucernate|rho');
    // What a score or the old restart left: the town's centre
    db.setDistance(row.id, 'stored', 6.7, false);
    await recomputeDistances(profile);
    const after = db.getWorkplaceRow(row.id, 'stored')!;
    assert.equal(after.distance_km, 1.5);
    assert.equal(after.distance_precise, 1);
    assert.deepEqual(await storedDistance({ id: row.id, title: row.title, location: row.location }, profile), { km: 1.5, precise: true });
  });
});

describe('the employer on the map, in the town the posting names (#232)', () => {
  // Invented: the town of Borgonuovo, its centre, and Altroborgo 40 km away in the same province
  const area = { lat: 45.0, lon: 9.0 };
  const hit = (name: string, lat: number, lon: number, town?: string) => ({
    name, category: 'office', type: 'estate_agent', lat: String(lat), lon: String(lon),
    display_name: `${name}, Via Roma, ${town ?? 'Borgonuovo'}, Provincia di Borgonuovo, Italia`,
    ...(town !== undefined && { address: { town, county: 'Borgonuovo' } }),
  });
  const pick = (company: string, hits: ReturnType<typeof hit>[], at: typeof area | null = area) => pickInTown(company, 'Borgonuovo', at, hits);

  it('takes no office in another town of the province, even named like the employer', () => {
    assert.equal(pick('Immobiliare Esempio', [hit('Immobiliare Esempio Altroborgo', 45.36, 9.0, 'Altroborgo')]), undefined);
    const here = hit('Immobiliare Esempio', 45.005, 9.0, 'Borgonuovo');
    assert.equal(pick('Immobiliare Esempio', [hit('Immobiliare Esempio Altroborgo', 45.36, 9.0, 'Altroborgo'), here])?.hit, here);
  });
  it('takes one whose address names the town, or one close to its centre when the map gives no town', () => {
    assert.equal(pick('Bar Centrale', [hit('Bar Centrale', 45.09, 9.0, 'Borgonuovo')])?.hit.name, 'Bar Centrale');
    assert.equal(pick('Bar Centrale', [hit('Bar Centrale', 45.02, 9.0)])?.hit.name, 'Bar Centrale');
    assert.equal(pick('Bar Centrale', [hit('Bar Centrale', 45.2, 9.0)]), undefined);
    // Nothing to measure from and no town on the map: not taken
    assert.equal(pick('Bar Centrale', [hit('Bar Centrale', 45.02, 9.0)], null), undefined);
  });
  it("calls a network's offices with different names in the town a chain, not another business with a word in common", () => {
    const network = pick('Immobiliare Esempio', [
      hit('Immobiliare Esempio Centro', 45.0, 9.0, 'Borgonuovo'), hit('Immobiliare Esempio Stazione', 45.02, 9.0, 'Borgonuovo'),
    ]);
    assert.equal(network?.several, true);
    const one = pick('Bar Centrale', [hit('Bar Centrale', 45.0, 9.0, 'Borgonuovo'), hit('Pasticceria Centrale', 45.02, 9.0, 'Borgonuovo')]);
    assert.equal(one?.several, false);
    // The same name over 1 km apart, as before
    assert.equal(pick('Bar Centrale', [hit('Bar Centrale', 45.0, 9.0, 'Borgonuovo'), hit('Bar Centrale', 45.02, 9.0, 'Borgonuovo')])?.several, true);
  });
});

describe("a chain's branch near the place the posting names", () => {
  const place = { name: 'Santa Giulia', lat: 45.4420, lon: 9.2330 };
  const hit = (name: string, lat: number, lon: number, address: string, category = 'shop') => ({
    name, category, type: 'supermarket', lat: String(lat), lon: String(lon), display_name: `${name}, ${address}`,
  });
  it('takes the shop whose address names the place, else the nearest, named like the company and close enough', () => {
    const other = hit('EuroSpin', 45.4333, 9.2480, 'Via Mecenate, Milano');
    const near = hit('EuroSpin', 45.4384, 9.2368, 'Via Bonfadini, Santa Giulia, Milano');
    assert.equal(pickBranch('Eurospin Italia', place, [other, near]), near);
    assert.equal(pickBranch('Eurospin', place, [other]), other);
    // Another business, or too far away (Peschiera Borromeo, about 9 km)
    assert.equal(pickBranch('Eurospin', place, [hit('Euronics', 45.4388, 9.2361, 'Santa Giulia')]), undefined);
    assert.equal(pickBranch('Eurospin', place, [hit('EuroSpin', 45.4348, 9.3472, 'Peschiera Borromeo')]), undefined);
    assert.equal(pickBranch('Eurospin', place, [hit('Eurospin', 45.4388, 9.2361, 'Santa Giulia', 'highway')]), undefined);
  });
  it('looks only for names the map can tell a shop by', () => {
    assert.ok(branchSearchable('Eurospin Italia S.p.A.'));
    assert.ok(branchSearchable('Bar Roma'));
    assert.equal(branchSearchable('Pizzeria Italia'), false);
    assert.equal(branchSearchable('MD'), false);
  });
});

describe("the workplace at the address on the employer's website (#110)", () => {
  // Invented: home, and the employer's address 2 km north, which the map doesn't know as a business
  const home = { lat: 45.53, lon: 9.04 };
  const profile = {
    id: 'site', location: { searchWhere: 'Rho', radiusKm: 10 }, home: { address: 'Via Roma 1, Rho', ...home },
  } as unknown as Profile;
  const posting = (id: string, found: number) => {
    const { row } = db.upsertJob({
      source: 'jooble', sourceId: id, title: 'Impiegato/a amministrativo/a', company: `Studio ${id}`, location: 'Rho (MI)',
      url: `https://example.com/${id}`,
    });
    db.createMatch(row.id, 'site', 'q', null);
    const key = `studio ${id}|rho`;
    db.saveCompany({ key, found, osm_name: null, osm_type: null, address: null, lat: null, lon: null }, LOOKUP_VERSION);
    db.setJobCompanyKey(row.id, key);
    db.setCompanySite(key, '["Via Verdi 3, 20017 Rho"]', 'Via Verdi 3, 20017 Rho', { lat: home.lat + 2 / 111.2, lon: home.lon });
    return row.id;
  };
  it('is where the card measures from, precise, for an employer the map does not know', async () => {
    const id = posting('site-1', 0);
    const work = await resolveWorkplace(db.getWorkplaceRow(id, 'site')!, profile, false);
    assert.deepEqual(work, { address: 'Via Verdi 3, 20017 Rho', source: 'site', approximate: false, lat: home.lat + 2 / 111.2, lon: home.lon });
    await recomputeDistances(profile);
    const after = db.getWorkplaceRow(id, 'site')!;
    assert.deepEqual([after.distance_km, after.distance_precise], [2, 1]);
    assert.equal(db.getMatch(id, 'site')?.workSource, 'site');
  });
  it("is not used for a chain the map knows: its website names the head office", async () => {
    const id = posting('site-2', 1);
    const work = await resolveWorkplace(db.getWorkplaceRow(id, 'site')!, profile, false);
    assert.notEqual(work?.source, 'site');
    assert.notEqual(db.getMatch(id, 'site')?.workSource, 'site');
  });
  it('none found on the map is stored too, and nothing is placed', () => {
    const id = posting('site-3', 0);
    db.setCompanySite('studio site-3|rho', '["Via Nessuna 1, 20017 Rho"]', 'Via Nessuna 1, 20017 Rho', null);
    const r = db.getWorkplaceRow(id, 'site')!;
    assert.deepEqual([r.company_site_address, r.company_site_lat, r.company_site_checked], [null, null, '["Via Nessuna 1, 20017 Rho"]']);
  });
});

describe('an address written in a posting or on a website, for a job that names only its province', () => {
  // Invented: the middle of the province of Borgonuovo, and Altroborgo in it, 80 km south
  const middle = { lat: 46, lon: 9 };
  const south = { lat: 46 - 80 / 111.2, lon: 9 };
  let at = south;
  let address: Record<string, string> = {};
  const [realFetch, realTimeout] = [globalThis.fetch, globalThis.setTimeout];
  before(() => {
    // The parts of the address only when they are asked for, as the map does
    globalThis.fetch = (async (url: string) => Response.json([
      { lat: String(at.lat), lon: '9', display_name: '', ...(url.includes('addressdetails=1') && { address }) },
    ])) as unknown as typeof fetch;
    // Lookups wait for their turn, a second apart (geo.ts): not in here
    globalThis.setTimeout = ((fn: () => void) => realTimeout(fn, 1)) as typeof setTimeout;
  });
  after(() => {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realTimeout;
  });
  const placed = (written: string, location: string) => geocodeWork(written, { location }, middle, 'user');

  it('is taken anywhere there, in the town or the postcode it writes', async () => {
    address = { town: 'Altroborgo', postcode: '25010', county: 'Borgonuovo e Valli' };
    assert.deepEqual(await placed('Via Verdi 3, Altroborgo', 'Provincia di Borgonuovo, Lombardia'), south);
    assert.deepEqual(await placed('Via Verdi 3, 25010', "Provincia dell'Alto Borgonuovo"), south);
    // A street of the same name somewhere else in the province
    assert.equal(await placed('Via Verdi 3, 20017 Rho', 'Provincia di Borgonuovo, Lombardia'), null);
    assert.equal(await placed('Via Verdi 3', 'Provincia di Borgonuovo, Lombardia'), null);
    // A job in the chief town itself is there
    assert.equal(await placed('Via Verdi 3, Altroborgo', 'Borgonuovo, Lombardia'), null);
  });

  it('is not taken that far in another province, whatever the map calls it', async () => {
    const [here, there] = ['Provincia di Borgonuovo, Lombardia', "Provincia di Aosta, Valle d'Aosta"];
    address = { town: 'Altroborgo', county: 'Reggio Emilia', state: 'Emilia-Romagna' };
    assert.equal(await placed('Via Verdi 3, Altroborgo', here), null);
    address = { town: 'Altroborgo', county: 'Pesaro e Urbino', state: 'Marche' };
    assert.equal(await placed('Via Verdi 3, Altroborgo', 'Provincia di Monza e della Brianza'), null);
    address = { town: 'Altroborgo', province: 'Massa-Carrara', state: 'Toscana' };
    assert.equal(await placed('Via Verdi 3, Altroborgo', here), null);
    assert.deepEqual(await placed('Via Verdi 3, Altroborgo', 'Provincia di Massa-Carrara, Toscana'), south);
    // Aosta has none: only its region
    address = { village: 'Altroborgo', state: "Valle d'Aosta / Vallée d'Aoste" };
    assert.equal(await placed('Via Verdi 3, Altroborgo', here), null);
    assert.deepEqual(await placed('Via Verdi 3, Altroborgo', there), south);
    // Another town of that name, 200 km away
    at = { lat: 46 - 200 / 111.2, lon: 9 };
    assert.equal(await placed('Via Verdi 3, Altroborgo', there), null);
  });
});

describe("a district of the job's own town, when it isn't the profile's (#110)", () => {
  // Invented: the profile's town Rho, and a job in Altavilla, 9 km away, whose district Borgo Fiume is 2 km north
  const centre = { lat: 45.6, lon: 9.0 };
  const fiume = { name: 'Borgo Fiume', lat: centre.lat + 2 / 111.2, lon: centre.lon };
  const profile = {
    id: 'town', location: { searchWhere: 'Rho', radiusKm: 10 }, home: { address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04 },
  } as unknown as Profile;
  // The profile's area as the cache has it: its town's districts are far from Altavilla, one is named like the job's
  // (set before these tests only: the ones above find no area cached)
  before(() => {
    db.saveAreaPlaces('v3|rho|10', {
      town: 'Rho', districts: [{ name: 'Borgo Fiume', km: 1, major: false, lat: 45.52, lon: 9.03 }],
      towns: [{ name: 'Altavilla', km: 9, major: true, lat: centre.lat, lon: centre.lon }],
    });
    db.savePlace(db.normalize('Altavilla (MI)'), centre);
  });
  const posting = (id: string, title: string) => {
    const { row } = db.upsertJob({
      source: 'jooble', sourceId: id, title, location: 'Altavilla (MI)', url: `https://example.com/${id}`,
      description: 'Per azienda cliente cerchiamo una persona per il magazzino.',
    });
    db.createMatch(row.id, 'town', 'q', null);
    return row.id;
  };
  it('is looked up once per town by the background loop, then placed from the cache', async () => {
    const id = posting('town-1', 'Magazziniere/a zona Molinetto');
    const before = await resolveWorkplace(db.getWorkplaceRow(id, 'town')!, profile, false);
    assert.equal(before?.address, 'Altavilla (MI)');
    // Not cached yet: the pass noted the town, and the loop asks Overpass for it once (a stand-in answers here)
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: { body: URLSearchParams }) => {
      sent.push(init.body.get('data') ?? '');
      const node = (name: string, lat: number, place = 'suburb') => ({ lat, lon: centre.lon, tags: { name, place } });
      return Response.json({ elements: [node('Molinetto', centre.lat - 1 / 111.2), node('Altavilla', centre.lat, 'town'), node(fiume.name, fiume.lat)] });
    }) as unknown as typeof fetch;
    try {
      assert.equal(await lookupJobTown(), true);
      assert.equal(await lookupJobTown(), false);
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /around:4000,45\.60000,9\.00000/);
    assert.doesNotMatch(sent[0]!, /45\.53/); // never the home
    assert.deepEqual(JSON.parse(db.getAreaPlaces(nearKey(centre))!.data).map((p: { name: string }) => p.name), ['Molinetto', 'Borgo Fiume']);
    const after = await resolveWorkplace(db.getWorkplaceRow(id, 'town')!, profile, false);
    assert.deepEqual(after, { address: 'Molinetto', source: 'area', approximate: true, lat: centre.lat - 1 / 111.2, lon: centre.lon });
    assert.equal(db.getWorkplaceRow(id, 'town')?.place_name, 'Molinetto');
  });
  it("takes the job town's district over one of the profile's town named the same", async () => {
    const id = posting('town-2', 'Addetto/a alle vendite Borgo Fiume');
    const work = await resolveWorkplace(db.getWorkplaceRow(id, 'town')!, profile, false);
    assert.deepEqual([work?.address, work?.lat], ['Borgo Fiume', fiume.lat]);
  });
  it('lists the places of the job town first', () => {
    const a = { name: 'A', lat: 1, lon: 1 };
    const b = { name: 'B', lat: 2, lon: 2 };
    assert.deepEqual(placesFor([a], [b]), [a, b]);
  });
});

describe('the bus minutes worked out in the background', () => {
  it('are worked out again only when a line runs out, not at every midnight', () => {
    const net = { version: 'v1', trips: [{ validUntil: '2026-12-10' }, { validUntil: '2026-12-20' }, {}] } as Parameters<typeof expiredTrips>[0];
    assert.equal(expiredTrips(net, '2026-12-05'), 0);
    assert.equal(expiredTrips(net, '2026-12-10'), 0);
    assert.equal(expiredTrips(net, '2026-12-11'), 1);
    assert.equal(expiredTrips(net, '2026-12-19'), 1);
    assert.equal(expiredTrips(net, '2026-12-21'), 2);
  });

  it('reach the pages card by card when few changed, else as one reload of the list', () => {
    // An open page (closed at the end: its keep-alive timer would hold the test run open)
    const written: string[] = [];
    let close = () => {};
    const res = {
      writeHead: () => res,
      write: (chunk: string) => written.push(chunk),
      on: (event: string, fn: () => void) => {
        if (event === 'close') close = fn;
        return res;
      },
    };
    addClient(res as unknown as ServerResponse, { type: 'status', data: {} });
    written.length = 0;
    tellChanged('p', new Set(['a', 'b']));
    assert.deepEqual(written.map((w) => w.split('\n')[0]), ['event: match', 'event: match']);
    written.length = 0;
    tellChanged('p', new Set(Array.from({ length: EACH_MAX + 1 }, (_, i) => `j${i}`)));
    assert.deepEqual(written, ['event: jobs\ndata: {"profileId":"p"}\n\n']);
    close();
  });
});
