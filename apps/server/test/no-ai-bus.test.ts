import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import type { ServiceDay, Trip } from '../src/transit/parse.ts';

// The bus time of the postings a profile with no AI at all gets (#230): nothing scores them, and the background loop
// placed only scored ones. Invented places on an invented bus line; no request leaves: fetch fails, the map is off.
process.env.NOMINATIM_ENABLED = 'false';
const realFetch = globalThis.fetch;
/** What was asked for, as an address writes it */
const asked: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  asked.push(String(url));
  throw new Error(`no network in tests: ${String(url)}`);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { needsLookup, workplaceStep } = await import('../src/workplace.ts');
const { LOOKUP_VERSION } = await import('../src/company.ts');
const { listProfiles, saveProfile, validateProfile } = await import('../src/profiles.ts');
const db = await import('../src/db.ts');
const { aiSetup } = await import('../src/models.ts');
const { saveNetwork } = await import('../src/transit/timetable.ts');
const { placeNumbers } = await import('../src/placeReports.ts');
const { seal } = await import('../src/secretBox.ts');

/** Claude, with a key: it can answer, though nothing here asks it (the texts name no street) */
const KEY = { sealed: seal(`sk-ant-${'k'.repeat(32)}`), hint: '…kkkk' };

// Home in Borgovecchio; Borgonuovo's centre about 7.9 km east
const HOME = { lat: 45.0, lon: 9.0 };
const BORGONUOVO = { lat: 45.0, lon: 9.1 };

function profile(id: string) {
  const p = validateProfile({
    id, name: 'Alex', location: { label: 'Borgovecchio', searchWhere: 'Borgovecchio', radiusKm: 20, allowedPlaces: ['Borgovecchio', 'Borgonuovo'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: [], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: false, minScore: 75 },
    home: { address: 'Via Roma 1, Borgovecchio', ...HOME },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  saveProfile(p);
}

/** One line from home to Borgonuovo on school weekdays, arriving at 08:40 */
function busLine() {
  const days: ServiceDay[] = ['S1', 'S2', 'S3', 'S4', 'S5'];
  const trip: Trip = {
    id: '1-0', line: '1', route: 'Borgovecchio-Borgonuovo', dayType: 'feriale', days,
    stops: [{ stop: 'Borgovecchio Piazza', time: 8 * 60 + 15 }, { stop: 'Borgonuovo Centro', time: 8 * 60 + 40 }],
    source: { file: 'test', page: 1, block: 1, column: 0 },
  };
  saveNetwork({
    trips: [trip],
    stops: {
      'Borgovecchio Piazza': { lat: HOME.lat, lon: HOME.lon + 0.001, source: 'gtfs', approximate: false },
      'Borgonuovo Centro': { lat: BORGONUOVO.lat, lon: BORGONUOVO.lon - 0.001, source: 'gtfs', approximate: false },
    },
    sources: ['test'], validFrom: '2026-01-01', validTo: '2027-12-31',
  });
}

/**
 * A posting in Borgonuovo, still to see for the profile; with an employer to look up when `company` is given. Its page
 * is on Jooble, which is never read, and its text names no street: the address is read without any request or AI
 */
function posting(id: string, profileId: string, company?: string): string {
  const { row } = db.upsertJob({
    source: 'jooble', sourceId: id, title: 'Segretario/a', location: 'Borgonuovo', url: `https://it.jooble.org/desc/${id}`,
    description: 'Segretario/a a Borgonuovo, tempo pieno.', ...(company && { company }),
  });
  db.createMatch(row.id, profileId, 'segretario', null);
  return row.id;
}

/** What the scorer does once the profile has an AI */
const scored = (jobId: string, profileId: string) =>
  db.db.prepare(`UPDATE matches SET status = 'scored', score = 80 WHERE job_id = ? AND profile_id = ?`).run(jobId, profileId);
const profileOf = (id: string) => listProfiles().find((p) => p.id === id)!;

describe('the background loop for a profile with no AI', () => {
  it('gives its unscored postings their bus time, and leaves those of a profile with an AI to their score', async () => {
    assert.equal(await aiSetup(), 'no-model', 'no model in the scratch folder');
    profile('senza-ai');
    profile('con-claude');
    // Claude chosen: its postings get their bus time once scored
    db.saveProfileAi('con-claude', 'anthropic', 'claude-haiku-5-5', 'household');
    db.savePlace(db.normalize('Borgonuovo'), BORGONUOVO);
    busLine();
    const mine = posting('bus-1', 'senza-ai');
    posting('bus-1', 'con-claude');

    await workplaceStep(listProfiles());

    const row = db.getWorkplaceRow(mine, 'senza-ai')!;
    assert.equal(row.score, null);
    assert.ok(row.bus_minutes !== null && row.bus_minutes >= 25 && row.bus_minutes <= 50, `about 35 min door to door, got ${row.bus_minutes}`);
    assert.equal(row.bus_walk, 0);
    assert.ok(row.distance_km !== null && row.distance_km > 7 && row.distance_km < 9, `about 7.9 km, got ${row.distance_km}`);
    // No AI asked for the posting's address: one installed later still reads it
    assert.equal(row.posting_checked_at, null);
    assert.equal(db.getWorkplaceRow(mine, 'con-claude')!.bus_minutes, null);
    // Stato counts it, as the card shows it
    const me = listProfiles().find((p) => p.id === 'senza-ai')!;
    const counted = placeNumbers(me, true, false);
    assert.equal(counted.total, 1);
    assert.equal(counted.bus?.missing, 0);
    assert.equal(placeNumbers(me, true).total, 0, 'with an AI only scored postings count');
  });

  it('takes the nearest postings first, and skips the hidden and the old ones', () => {
    const near = posting('order-near', 'ordine');
    const far = posting('order-far', 'ordine');
    const unknown = posting('order-unknown', 'ordine');
    const hidden = posting('order-hidden', 'ordine');
    const old = posting('order-old', 'ordine');
    const saved = posting('order-saved', 'ordine');
    db.setDistance(near, 'ordine', 2, false);
    db.setDistance(far, 'ordine', 15, false);
    db.setDistance(saved, 'ordine', 30, false);
    db.setUserState(hidden, 'ordine', 'hidden');
    db.setUserState(saved, 'ordine', 'saved');
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(new Date(Date.now() - 30 * 86_400_000).toISOString(), old);
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(new Date(Date.now() - 30 * 86_400_000).toISOString(), saved);
    assert.deepEqual(db.unscoredWorkplaces('ordine').map((r) => r.job_id), [near, far, saved, unknown]);
  });

  it("never waits for the AI to read the posting's address, and checks a named employer once", () => {
    const row = {
      title: 'Segretario/a', location: 'Borgonuovo', company: 'Studio Prova', company_key: 'studio prova|borgonuovo', score: null, work_lat: null,
      posting_checked_at: null, posting_lat: null, company_lat: null, company_checked_at: '2026-12-01T10:00:00Z', company_lookup_v: 99, place_name: null,
      branch_checked_at: null, branch_lookup_v: null, company_found: 0, site_url: null, site_addresses: null, company_site_checked: null, company_site_lat: null,
    };
    assert.equal(needsLookup(row), true, 'with an AI: the address in the posting');
    assert.equal(needsLookup(row, false), false);
    // Never checked: scoring is what checks the employer otherwise
    assert.equal(needsLookup({ ...row, company_key: null, company_checked_at: null }, false), true);
    // Scored, and still without a key: published for a business it doesn't name
    assert.equal(needsLookup({ ...row, company_key: null, company_checked_at: null, score: 80 }, false), false);
    assert.equal(needsLookup({ ...row, company: null, company_key: null, company_checked_at: null }, false), false);
  });

  it("reads the posting's address once the profile gets an AI, though it was looked up without one", async () => {
    profile('poi-ai');
    const job = posting('later-1', 'poi-ai', 'Studio Esempio');
    // Without an AI: the employer is checked, the address isn't read
    await workplaceStep([profileOf('poi-ai')]);
    assert.notEqual(db.getWorkplaceRow(job, 'poi-ai')!.company_key, null);
    assert.equal(db.getWorkplaceRow(job, 'poi-ai')!.posting_checked_at, null);
    // An AI chosen, and the posting scored: now its address is read
    db.saveProfileAi('poi-ai', 'anthropic', 'claude-haiku-5-5', KEY);
    scored(job, 'poi-ai');
    await workplaceStep([profileOf('poi-ai')]);
    assert.notEqual(db.getWorkplaceRow(job, 'poi-ai')!.posting_checked_at, null);
  });

  it("while the profile's AI on the internet can't answer, never waits for it, and leaves the address to read later", async () => {
    profile('solo-internet');
    // The household's key, which there isn't
    db.saveProfileAi('solo-internet', 'anthropic', 'claude-haiku-5-5', 'household');
    const company = (name: string, version: number) => {
      const key = `${db.normalize(name)}|borgonuovo`;
      db.saveCompany({ key, found: 0, osm_name: null, osm_type: null, address: null, lat: null, lon: null }, version);
      return key;
    };
    const { row: whole } = db.upsertJob({
      source: 'adzuna', sourceId: 'whole-1', title: 'Segretario/a', location: 'Borgonuovo', url: '', company: 'Ditta Vista',
      description: 'Segretario/a in Via Prova 5, Borgonuovo.', fullText: true,
    });
    db.createMatch(whole.id, 'solo-internet', 'segretario', null);
    db.setJobCompanyKey(whole.id, company('Ditta Vista', LOOKUP_VERSION));
    const marked = posting('whole-2', 'solo-internet', 'Ditta Da Rivedere');
    db.setJobCompanyKey(marked, company('Ditta Da Rivedere', 0));
    db.setPostingAddress(marked, null, null);
    for (const id of [whole.id, marked, posting('whole-3', 'solo-internet')]) scored(id, 'solo-internet');

    await workplaceStep([profileOf('solo-internet')]);
    // The employer an update has marked is looked up at the first pass
    assert.ok(asked.some((url) => url.includes('Ditta+Da+Rivedere')));
    // The other has its bus time from what is stored, and its address is still to read
    assert.notEqual(db.getWorkplaceRow(whole.id, 'solo-internet')!.bus_minutes, null);
    assert.equal(db.getWorkplaceRow(whole.id, 'solo-internet')!.posting_checked_at, null);
  });

  it('places the scored postings of the other profiles first, however many a profile with no AI has', async () => {
    profile('molti');
    profile('valutati');
    db.saveProfileAi('valutati', 'anthropic', 'claude-haiku-5-5', KEY);
    const many = Array.from({ length: 5 }, (_, i) => posting(`many-${i}`, 'molti', `Ditta Esempio ${i}`));
    const good = posting('good-1', 'valutati', 'Ditta Valutata');
    scored(good, 'valutati');

    // The profile with no AI listed first, as in the profiles' order
    await workplaceStep([profileOf('molti'), profileOf('valutati')]);
    const row = db.getWorkplaceRow(good, 'valutati')!;
    assert.notEqual(row.posting_checked_at, null, 'the scored posting was looked up first');
    assert.ok(row.bus_minutes !== null, 'and has its bus time');
    // The unscored ones waited for their lookup, with the bus time to the town's centre meanwhile
    assert.ok(many.every((id) => db.getWorkplaceRow(id, 'molti')!.company_key === null));
    assert.ok(many.every((id) => db.getWorkplaceRow(id, 'molti')!.bus_minutes !== null));
    // Then theirs, one a pass
    await workplaceStep([profileOf('molti'), profileOf('valutati')]);
    assert.equal(many.filter((id) => db.getWorkplaceRow(id, 'molti')!.company_key !== null).length, 1);
  });

  it('looks up again the employers an update has marked, or looked up long ago, after the postings never read, of any profile', async () => {
    profile('altri');
    db.saveProfileAi('altri', 'anthropic', 'claude-haiku-5-5', KEY);
    /** A posting, scored but for «molti»; `marked`: its employer was looked up before, the older way (placed on the map, or not) */
    const waiting = (id: string, profileId: string, company: string, marked?: { lat: number; lon: number } | null) => {
      const job = posting(id, profileId, company);
      const key = `${db.normalize(company)}|borgonuovo`;
      if (marked !== undefined) {
        db.saveCompany({ key, found: marked ? 1 : 0, osm_name: null, osm_type: null, address: null, lat: marked?.lat ?? null, lon: marked?.lon ?? null }, 0);
      }
      db.setJobCompanyKey(job, key);
      if (profileId !== 'molti') scored(job, profileId);
      return job;
    };
    const again = [waiting('again-1', 'valutati', 'Ditta Segnata Prima', null), waiting('again-2', 'valutati', 'Ditta Sulla Mappa', BORGONUOVO)];
    db.setPostingAddress(again[0]!, null, null);
    // Not marked, but looked up long ago
    db.db.exec(`UPDATE companies SET lookup_v = 99, checked_at = '2026-01-01' WHERE key = 'ditta sulla mappa|borgonuovo'`);
    const first = [
      waiting('first-1', 'altri', 'Ditta Segnata', null), waiting('first-2', 'altri', 'Ditta Mai Vista'),
      // An older release kept the agency's office, which is no workplace
      waiting('first-3', 'altri', 'Adecco Italia', BORGONUOVO),
    ];
    waiting('again-3', 'molti', 'Ditta Segnata Ieri', null);
    // Read, those; of the others, the employer asked for (Wikipedia's search)
    const passes: number[][] = [];
    for (let i = 0; i < 5; i++) {
      await workplaceStep([profileOf('molti'), profileOf('valutati'), profileOf('altri')]);
      passes.push([
        first.filter((id) => db.getWorkplaceRow(id, 'altri')!.posting_checked_at !== null).length,
        ['Ditta+Segnata+Prima', 'Ditta+Sulla+Mappa'].filter((name) => asked.some((url) => url.includes(name))).length,
      ]);
    }
    // One a pass, and still before the unscored postings of a profile with no AI
    assert.deepEqual(passes, [[1, 0], [2, 0], [3, 0], [3, 1], [3, 2]]);
    // Among those too the marked one waits, though the newest comes first
    const seen = () => db.unscoredWorkplaces('molti').filter((r) => r.company_key !== null).length;
    const before = seen();
    await workplaceStep([profileOf('molti')]);
    assert.equal(seen(), before + 1);
  });
});
