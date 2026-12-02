import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { payView } from '../../../shared/pay.ts';
import { employerOf, hasAddress, namesEmployer, passesQuick, QUICK_FILTERS, writesPay } from '../../../shared/rules.ts';
import type { JobFacts, Match, QuickFilter } from '../../../shared/types.ts';
import { filterMatches, quickCounts, type Filters } from '../../web/src/lib/matches.ts';

// «Con indirizzo», «Azienda indicata», «Stipendio scritto»: the rules (shared/rules.ts), the lists of the web UI
// (lib/matches.ts) and the archive the server pages in SQL (listArchive), which must agree on every posting

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});
const now = new Date().toISOString();
const match = (m: Partial<Match>): Match => ({
  jobId: 'j1', profileId: 'p', source: 'freehire', title: 'Segretario/a', company: 'Rossi srl', location: 'Rho',
  url: 'https://example.com/1', postedAt: null, salary: null, contract: null, firstSeenAt: now, status: 'scored',
  filterReason: null, score: 80, track: 'main', reasons: [], redFlags: [], error: null, userState: 'new', application: null,
  notifiedAt: null, trust: 75, trustNotes: [], anonymous: false, companyAddress: null, employer: 'Rossi srl', publisher: null, employerAbout: null,
  companyAbout: null, companySite: null, companyWiki: null, companyBraveAt: null, companyPostings: 1, telegramMessageId: null, retryAfter: null,
  roles: [], facts: null, pay: null, distanceKm: null, distancePrecise: false, workAddress: null, workSource: 'area',
  busMinutes: null, busApprox: false, partTime: false, excerpt: false, ...m,
});
const filters = (f: Partial<Filters> = {}): Filters => ({
  bucket: 'inbox', sort: 'score', since: null, minScore: 50, track: 'all', place: 'all', query: '', hideFluff: true, maxKm: 0, ...f,
});
const ids = (list: { jobId: string }[]) => list.map((m) => m.jobId).sort();
/** Every combination of quick filters, none included */
const SUBSETS: QuickFilter[][] = [[], ['address'], ['employer'], ['pay'], ['address', 'employer'], ['address', 'pay'],
  ['employer', 'pay'], ['address', 'employer', 'pay']];

describe('the quick filter rules', () => {
  it('knows the address when it is typed, found on the map or written in the posting, not with the town alone', () => {
    assert.ok(hasAddress({ workAddress: 'Via Roma 1, Borgonuovo', workSource: 'manual' }));
    assert.ok(hasAddress({ workAddress: 'Via Roma 1, Borgonuovo', workSource: 'company' }));
    assert.ok(hasAddress({ workAddress: 'Via Roma 1, Borgonuovo', workSource: 'posting' }));
    assert.ok(!hasAddress({ workAddress: null, workSource: 'area' }));
    assert.ok(!hasAddress({ workAddress: 'Borgonuovo', workSource: 'area' }));
  });

  it('counts the employer only when the posting names it', () => {
    assert.ok(namesEmployer(employerOf({ company: 'Bar Centrale', facts: null })));
    assert.ok(namesEmployer(employerOf({ company: 'Agenzia Lavoro Facile', facts: facts({ employer: 'Studio Dentistico Sorriso' }) })));
    // A staffing agency that keeps it anonymous, or a description where the name should be
    assert.ok(!namesEmployer(employerOf({ company: 'Adecco Italia Spa', facts: facts({ intermediary: true }) })));
    assert.ok(!namesEmployer(employerOf({ company: 'Selezioni Orobiche', facts: facts({ employer: 'azienda attiva nel settore delle forniture' }) })));
  });

  it('counts the pay only when the posting writes it, never an estimate from the CCNL', () => {
    const cases: { salary: string | null; facts: JobFacts | null; roles: string[]; written: boolean }[] = [
      { salary: null, facts: facts({ pay: { min: 1300, max: 1500, period: 'month', net: false } }), roles: [], written: true },
      { salary: '9,50 €/ora lordi', facts: null, roles: [], written: true },
      { salary: 'RAL 25k', facts: facts({ ccnl: 'Commercio', level: '4' }), roles: [], written: true },
      { salary: null, facts: facts({ ccnl: 'Commercio', level: '4' }), roles: [], written: false },
      { salary: null, facts: null, roles: ['Segretario/a'], written: false },
      { salary: 'da definire', facts: null, roles: [], written: false },
      { salary: null, facts: null, roles: [], written: false },
    ];
    for (const c of cases) {
      assert.equal(writesPay(c), c.written, JSON.stringify(c));
      // The same answer as the pay the card shows: written, not estimated
      const pay = payView(c);
      assert.equal(pay !== null && !pay.estimated, c.written, JSON.stringify(c));
    }
  });
});

describe('the quick filters in the lists', () => {
  const placed = { workAddress: 'Via Roma 1, Rho', workSource: 'posting' } as const;
  const written = { salary: '1.400 €/mese', pay: payView({ salary: '1.400 €/mese', facts: null, roles: [] }) };
  const list = [
    match({ jobId: 'all', ...placed, ...written }),
    match({ jobId: 'address', ...placed, employer: null, publisher: 'Agenzia', score: 90 }),
    match({ jobId: 'employer', track: 'retail' }),
    match({ jobId: 'pay', ...written, employer: null, publisher: 'Agenzia', title: 'Magazziniere/a' }),
    match({ jobId: 'none', employer: null, publisher: 'Agenzia' }),
    // Under the score filter: counted in its line only when it passes the quick filters too
    match({ jobId: 'low', ...placed, score: 30 }),
  ];

  it('keep the postings that pass all of them, together with the other filters and the search', () => {
    assert.deepEqual(ids(filterMatches(list, filters({ quick: ['address'] })).list), ['address', 'all']);
    assert.deepEqual(ids(filterMatches(list, filters({ quick: ['address', 'employer'] })).list), ['all']);
    assert.deepEqual(ids(filterMatches(list, filters({ quick: ['employer'], track: 'retail' })).list), ['employer']);
    assert.deepEqual(ids(filterMatches(list, filters({ quick: ['pay'], query: 'magazzin' })).list), ['pay']);
    assert.deepEqual(ids(filterMatches(list, filters({ quick: [] })).list), ['address', 'all', 'employer', 'none', 'pay']);
    assert.equal(filterMatches(list, filters({ quick: ['address'] })).hiddenByScore, 1);
    assert.equal(filterMatches(list, filters({ quick: ['pay'] })).hiddenByScore, 0);
    // Saved jobs and applications too
    const saved = list.map((m) => ({ ...m, userState: 'saved' as const }));
    assert.deepEqual(ids(filterMatches(saved, filters({ bucket: 'saved', quick: ['pay'] })).list), ['all', 'pay']);
  });

  it('count what each would keep of the list, with the ones already on, also when it would keep nothing', () => {
    assert.deepEqual(quickCounts(list, filters()), { address: 2, employer: 2, pay: 2 });
    assert.deepEqual(quickCounts(list, filters({ quick: ['address'] })), { address: 2, employer: 1, pay: 1 });
    assert.deepEqual(quickCounts(list, filters({ quick: ['employer'], track: 'retail' })), { address: 0, employer: 1, pay: 0 });
    // A posting opened in this visit stays in the list under the score filter, and is counted
    assert.deepEqual(quickCounts(list, filters({ keep: new Set(['low']) })), { address: 3, employer: 3, pay: 2 });
  });
});

describe('the quick filters in the archive', () => {
  it('filter and count the archive in SQL exactly as the browser does with the same postings', async () => {
    const db = await import('../src/db.ts');
    const P = 'quick';
    let n = 0;
    const seed = (s: {
      company: string; facts?: JobFacts; salary?: string; manual?: boolean; posting?: boolean;
      map?: { found: number; lat: number | null };
    }) => {
      const job = db.upsertJob({
        source: 'freehire', sourceId: `q-${++n}`, title: `Receptionist ${n}`, company: s.company, location: 'Borgonuovo (XX)',
        url: `https://example.com/q/${n}`, salary: s.salary,
      }).row;
      if (s.facts) db.saveFacts(job.id, s.facts, 3);
      db.createMatch(job.id, P, 'q', null);
      db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, user_state = 'hidden' WHERE job_id = ? AND profile_id = ?`)
        .run(40 + n, job.id, P);
      if (s.manual) db.setManualWorkplace(job.id, P, `Via Manuale ${n}, Borgonuovo`, { lat: 45.1, lon: 9.1 });
      if (s.posting) db.setPostingAddress(job.id, `Via Annuncio ${n}, Borgonuovo`, { lat: 45.2, lon: 9.2 });
      if (s.map) {
        const key = `${s.company.toLowerCase()}|borgonuovo`;
        db.saveCompany({
          key, found: s.map.found, osm_name: s.company, osm_type: 'office', address: s.map.found ? `Via Mappa ${n}, Borgonuovo` : null,
          lat: s.map.lat, lon: s.map.lat === null ? null : 9.3,
        }, 1);
        db.setJobCompanyKey(job.id, key);
      }
      return job.id;
    };
    const monthly = facts({ pay: { min: 1300, max: 1500, period: 'month', net: false } });
    const estimate = facts({ ccnl: 'Commercio', level: '4' });
    const anonymous = facts({ intermediary: true, employerAbout: 'studio medico in centro' });
    // What each posting passes, by hand: address, employer, pay
    const expected = new Map<string, [boolean, boolean, boolean]>([
      [seed({ company: 'Studio Dentistico Sorriso', manual: true, facts: monthly }), [true, true, true]],
      [seed({ company: 'Ottica Bellavista', map: { found: 1, lat: 45.3 }, facts: estimate }), [true, true, false]],
      // An agency on the map: its office is not the workplace; the address written in its posting is
      [seed({ company: 'Adecco Italia Spa', map: { found: 1, lat: 45.3 }, posting: true, facts: anonymous, salary: '10 €/ora' }), [true, false, true]],
      [seed({ company: 'Adecco Italia Spa', map: { found: 1, lat: 45.3 }, facts: anonymous }), [false, false, false]],
      // Looked up but not found, or found without a position: the town only
      [seed({ company: 'Bar Centrale', map: { found: 0, lat: null } }), [false, true, false]],
      [seed({ company: 'Panificio Rossi', map: { found: 1, lat: null }, salary: 'RAL 25k' }), [false, true, true]],
      [seed({ company: 'Selezioni Srl', posting: true, facts: facts({ employer: 'azienda attiva nel settore delle forniture' }) }), [true, false, false]],
      [seed({ company: 'Ferramenta Colombo', salary: 'da definire', facts: estimate }), [false, true, false]],
    ]);

    const page = (quick: QuickFilter[]) => db.listArchive(P, { bucket: 'hidden', sort: 'score', quick, offset: 0, limit: 100 });
    const all = page([]).matches;
    assert.equal(all.length, expected.size);
    // The rules on the postings as the browser gets them
    for (const m of all) {
      assert.deepEqual(QUICK_FILTERS.map((k) => passesQuick(m, [k])), expected.get(m.jobId), m.company ?? '');
    }
    for (const quick of SUBSETS) {
      const server = page(quick);
      const browser = filterMatches(all, filters({ bucket: 'hidden', quick }));
      assert.deepEqual(ids(server.matches), ids(browser.list), quick.join(','));
      assert.equal(server.total, browser.list.length, quick.join(','));
      assert.deepEqual(server.quickCounts, quickCounts(all, filters({ bucket: 'hidden', quick })), quick.join(','));
    }
  });
});
