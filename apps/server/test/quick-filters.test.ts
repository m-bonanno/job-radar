import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { payView } from '../../../shared/pay.ts';
import {
  employerOf, hasAddress, hasStars, namesEmployer, passesQuick, QUICK_FILTERS, toggleQuick, toRate, writesPay,
} from '../../../shared/rules.ts';
import type { JobFacts, ListSort, QuickFilter } from '../../../shared/types.ts';
import { filterMatches, quickCounts, type Filters } from '../../web/src/lib/matches.ts';

// «Indirizzo preciso», «Nome dell'azienda», «Stipendio indicato», «Con le tue stelle», «Senza stelle»: the rules
// (shared/rules.ts), and the archive the server pages in SQL (listArchive), which must agree on every posting with
// the lists of the web UI (lib/matches.ts, tested in apps/web/test/quick-filters.test.ts), in its order too

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});
const filters = (f: Partial<Filters> = {}): Filters => ({
  bucket: 'inbox', sort: 'score', since: null, minScore: 50, track: 'all', place: 'all', query: '', hideFluff: true, maxKm: 0, ...f,
});
const ids = (list: { jobId: string }[]) => list.map((m) => m.jobId).sort();
/** Every combination of quick filters, none included (both rating ones too, which the buttons never send) */
const FACTS: QuickFilter[][] = [[], ['address'], ['employer'], ['pay'], ['address', 'employer'], ['address', 'pay'],
  ['employer', 'pay'], ['address', 'employer', 'pay']];
const SUBSETS: QuickFilter[][] = FACTS.flatMap((f) => [[], ['rated'], ['unrated'], ['rated', 'unrated']].map((r) => [...f, ...r] as QuickFilter[]));

describe('the quick filter rules', () => {
  it('knows the address when it is typed, found on the map or written in the posting, not with the town alone', () => {
    assert.ok(hasAddress({ workAddress: 'Via Roma 1, Borgonuovo', workSource: 'manual' }));
    assert.ok(hasAddress({ workAddress: 'Via Roma 1, Borgonuovo', workSource: 'company' }));
    assert.ok(hasAddress({ workAddress: 'Via Roma 1, Borgonuovo', workSource: 'posting' }));
    assert.ok(!hasAddress({ workAddress: null, workSource: 'area' }));
    assert.ok(!hasAddress({ workAddress: 'Borgonuovo', workSource: 'area' }));
  });

  it('counts the employer only when the posting names it', () => {
    const title = 'Receptionist';
    assert.ok(namesEmployer(employerOf({ company: 'Bar Centrale', facts: null, title })));
    assert.ok(namesEmployer(employerOf({ company: 'Agenzia Lavoro Facile', facts: facts({ employer: 'Studio Dentistico Sorriso' }), title })));
    // A staffing agency that keeps it anonymous, or a description where the name should be
    assert.ok(!namesEmployer(employerOf({ company: 'Adecco Italia Spa', facts: facts({ intermediary: true }), title })));
    assert.ok(!namesEmployer(employerOf({ company: 'Selezioni Orobiche', facts: facts({ employer: 'azienda attiva nel settore delle forniture' }), title })));
    // A staffing agency the AI read as the employer (#232), unless the job is one of its own recruiters'
    const signed = facts({ employer: 'Orizzonti ApL', intermediary: false });
    assert.ok(!namesEmployer(employerOf({ company: 'Orizzonti ApL', facts: signed, title })));
    assert.ok(namesEmployer(employerOf({ company: 'Orizzonti ApL', facts: signed, title: 'Recruiter' })));
  });

  it('counts as rated a posting with stars, and to rate a scored one without (a weak «no» alone is no stars)', () => {
    const rating = (stars: number | null) => ({ stars, reasons: [], note: '', at: '2026-12-01T10:00:00Z' });
    assert.ok(hasStars({ rating: rating(4) }));
    assert.ok(!hasStars({ rating: rating(null) }));
    assert.ok(!hasStars({ rating: null }));
    assert.ok(toRate({ status: 'scored', rating: null }));
    assert.ok(toRate({ status: 'scored', rating: rating(null) }));
    assert.ok(!toRate({ status: 'scored', rating: rating(1) }));
    assert.ok(!toRate({ status: 'pending', rating: null }));
    assert.ok(!toRate({ status: 'filtered', rating: null }));
  });

  it('turns one rating filter off when the other goes on, and keeps the order of the buttons', () => {
    assert.deepEqual(toggleQuick([], 'rated'), ['rated']);
    assert.deepEqual(toggleQuick(['pay', 'rated'], 'unrated'), ['pay', 'unrated']);
    assert.deepEqual(toggleQuick(['unrated'], 'address'), ['address', 'unrated']);
    assert.deepEqual(toggleQuick(['address', 'unrated'], 'unrated'), ['address']);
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

describe('the quick filters in the archive', () => {
  it('filter and count the archive in SQL exactly as the browser does with the same postings', async () => {
    const db = await import('../src/db.ts');
    const P = 'quick';
    let n = 0;
    const seed = (s: {
      company: string; title?: string; facts?: JobFacts; salary?: string; manual?: boolean; posting?: boolean;
      map?: { found: number; lat: number | null };
      /** «Ti piace?» (null: the weak «no» of «Non mi interessa» alone) */
      stars?: number | null;
      status?: 'error';
    }) => {
      const job = db.upsertJob({
        source: 'freehire', sourceId: `q-${++n}`, title: s.title ?? `Receptionist ${n}`, company: s.company, location: 'Borgonuovo (XX)',
        url: `https://example.com/q/${n}`, salary: s.salary,
      }).row;
      if (s.facts) db.saveFacts(job.id, s.facts, 3);
      db.createMatch(job.id, P, 'q', null);
      db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, user_state = 'hidden' WHERE job_id = ? AND profile_id = ?`)
        .run(40 + n, job.id, P);
      if (s.status) db.db.prepare('UPDATE matches SET status = ?, score = NULL WHERE job_id = ? AND profile_id = ?').run(s.status, job.id, P);
      if (s.stars !== undefined) db.saveRating(db.getMatch(job.id, P)!, { stars: s.stars, reasons: [], note: '' });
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
    // What each posting passes, by hand: address, employer, pay, rated, to rate
    type Passes = [boolean, boolean, boolean, boolean, boolean];
    const expected = new Map<string, Passes>([
      [seed({ company: 'Studio Dentistico Sorriso', manual: true, facts: monthly, stars: 5 }), [true, true, true, true, false]],
      [seed({ company: 'Ottica Bellavista', map: { found: 1, lat: 45.3 }, facts: estimate }), [true, true, false, false, true]],
      // An agency on the map: its office is not the workplace; the address written in its posting is
      [seed({ company: 'Adecco Italia Spa', map: { found: 1, lat: 45.3 }, posting: true, facts: anonymous, salary: '10 €/ora', stars: 2 }),
        [true, false, true, true, false]],
      [seed({ company: 'Adecco Italia Spa', map: { found: 1, lat: 45.3 }, facts: anonymous, stars: null }), [false, false, false, false, true]],
      // An agency the AI read as the employer (#232): the employer is not named; its own recruiter's job names it
      [seed({ company: 'Orizzonti ApL', facts: facts({ employer: 'Orizzonti ApL', intermediary: false }) }), [false, false, false, false, true]],
      [seed({ company: 'Orizzonti ApL', title: 'Recruiter junior', facts: facts({ employer: 'Orizzonti ApL', intermediary: false }) }),
        [false, true, false, false, true]],
      // Looked up but not found, or found without a position: the town only
      [seed({ company: 'Bar Centrale', map: { found: 0, lat: null }, stars: 2 }), [false, true, false, true, false]],
      [seed({ company: 'Panificio Rossi', map: { found: 1, lat: null }, salary: 'RAL 25k' }), [false, true, true, false, true]],
      [seed({ company: 'Selezioni Srl', posting: true, facts: facts({ employer: 'azienda attiva nel settore delle forniture' }) }),
        [true, false, false, false, true]],
      [seed({ company: 'Ferramenta Colombo', salary: 'da definire', facts: estimate, stars: 4 }), [false, true, false, true, false]],
      // Never scored: nothing to rate yet
      [seed({ company: 'Cartoleria Riva', status: 'error' }), [false, true, false, false, false]],
    ]);

    const page = (quick: QuickFilter[], sort: ListSort = 'score') => db.listArchive(P, { bucket: 'hidden', sort, quick, offset: 0, limit: 100 });
    const all = page([]).matches;
    assert.equal(all.length, expected.size);
    // The rules on the postings as the browser gets them
    for (const m of all) {
      assert.deepEqual(QUICK_FILTERS.map((k) => passesQuick(m, [k])), expected.get(m.jobId), m.company ?? '');
    }
    // The card of the agency read as the employer: published by it, the employer not named
    const agency = all.find((m) => m.company === 'Orizzonti ApL' && m.title.startsWith('Receptionist'));
    assert.deepEqual([agency?.employer, agency?.publisher], [null, 'Orizzonti ApL']);
    for (const quick of SUBSETS) {
      const server = page(quick);
      const browser = filterMatches(all, filters({ bucket: 'hidden', quick }));
      assert.deepEqual(ids(server.matches), ids(browser.list), quick.join(','));
      assert.equal(server.total, browser.list.length, quick.join(','));
      assert.deepEqual(server.quickCounts, quickCounts(all, filters({ bucket: 'hidden', quick })), quick.join(','));
    }
    // «Senza stelle» counts what it would show even while «Con le tue stelle» is on
    assert.equal(page(['rated']).quickCounts.unrated, 6);
    assert.equal(page(['employer', 'rated']).quickCounts.unrated, 3);
    // The same order: by your stars, then as «Più adatti prima»
    const order = (list: { jobId: string }[]) => list.map((m) => m.jobId);
    for (const sort of ['score', 'stars'] as ListSort[]) {
      assert.deepEqual(order(page([], sort).matches), order(filterMatches(all, filters({ bucket: 'hidden', sort })).list), sort);
    }
    const stars = page([], 'stars').matches.map((m) => m.rating?.stars ?? null);
    assert.deepEqual(stars.slice(0, 4), [5, 4, 2, 2]);
  });
});
