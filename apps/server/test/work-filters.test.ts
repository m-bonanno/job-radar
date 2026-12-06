import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  COUNTRY_FILTERS, LANGUAGE_FILTERS, MODE_FILTERS, passesWork, type WorkFilters, type WorkTagged,
} from '../../../shared/rules.ts';
import type { JobFacts, LanguageNeed } from '../../../shared/types.ts';
import { filterMatches, type Filters } from '../../web/src/lib/matches.ts';

// «Come si lavora», «Paese», «Lingue» (#223): the rule (shared/rules.ts), and the archive the server filters in SQL
// (jr_work), which must agree on every posting with the lists of the web UI (lib/matches.ts)

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});
const need = (lang: LanguageNeed['lang'], plus = false): LanguageNeed => ({ lang, level: null, plus });
const tagged = (t: Partial<WorkTagged>): WorkTagged => ({ workMode: null, country: null, language: null, facts: null, ...t });
const work = (w: Partial<WorkFilters>): WorkFilters => ({ mode: 'all', country: 'all', lang: 'all', ...w });

describe('the work filters', () => {
  it('keeps one mode, remote or hybrid, or on site with the postings that say nothing', () => {
    const remote = tagged({ workMode: 'remoto' });
    const hybrid = tagged({ workMode: 'ibrido' });
    const office = tagged({ workMode: 'sede' });
    const unsaid = tagged({});
    const kept = (mode: WorkFilters['mode']) => [remote, hybrid, office, unsaid].map((m) => passesWork(m, work({ mode })));
    assert.deepEqual(kept('all'), [true, true, true, true]);
    assert.deepEqual(kept('remoto'), [true, false, false, false]);
    assert.deepEqual(kept('ibrido'), [false, true, false, false]);
    assert.deepEqual(kept('flessibile'), [true, true, false, false]);
    assert.deepEqual(kept('sede'), [false, false, true, true]);
  });

  it('counts as abroad a foreign country and a remote job open to all Europe or the world, as Italy the rest', () => {
    const cases = [tagged({}), tagged({ country: 'Italia' }), tagged({ country: 'Spagna' }), tagged({ country: 'Europa' }),
      tagged({ country: 'Tutto il mondo' })];
    assert.deepEqual(cases.map((m) => passesWork(m, work({ country: 'italia' }))), [true, true, false, false, false]);
    assert.deepEqual(cases.map((m) => passesWork(m, work({ country: 'estero' }))), [false, false, true, true, true]);
  });

  it('keeps for «Solo italiano» the Italian postings that ask for no other language, a welcome one aside', () => {
    const only = (m: WorkTagged) => passesWork(m, work({ lang: 'italiano' }));
    assert.ok(only(tagged({})));
    assert.ok(only(tagged({ facts: facts({ languages: [need('it'), need('en', true)] }) })));
    assert.ok(!only(tagged({ facts: facts({ languages: [need('en')] }) })));
    assert.ok(!only(tagged({ language: 'en' })));
  });

  it('keeps for one language the postings written in it or asking for it, required or welcome', () => {
    const english = (m: WorkTagged) => passesWork(m, work({ lang: 'en' }));
    assert.ok(english(tagged({ language: 'en' })));
    assert.ok(english(tagged({ facts: facts({ languages: [need('en')] }) })));
    assert.ok(english(tagged({ facts: facts({ languages: [need('de'), need('en', true)] }) })));
    assert.ok(!english(tagged({ language: 'de', facts: facts({ languages: [need('de')] }) })));
    assert.ok(!english(tagged({})));
  });

  it('needs every filter chosen', () => {
    const m = tagged({ workMode: 'remoto', country: 'Europa', language: 'en' });
    assert.ok(passesWork(m, work({ mode: 'remoto', country: 'estero', lang: 'en' })));
    assert.ok(!passesWork(m, work({ mode: 'remoto', country: 'italia', lang: 'en' })));
  });
});

const ENGLISH = 'We are looking for a receptionist to join our team. You will work with our clients and the role is full time. '
  + 'Your skills and experience are important to us, and we will train you. The team is friendly and our office is in the centre.';
const ITALIAN = 'Cerchiamo un receptionist per il nostro studio. Il lavoro è a tempo pieno, con contratto a tempo indeterminato. '
  + "Offriamo formazione e un ambiente sereno: è richiesta esperienza di almeno due anni nella stessa mansione e la conoscenza del pacchetto Office.";

describe('the work filters in the archive', () => {
  it('filter the archive in SQL exactly as the browser does with the same postings', async () => {
    const db = await import('../src/db.ts');
    const P = 'work';
    let n = 0;
    const seed = (s: { location: string; facts?: JobFacts; description?: string }) => {
      const job = db.upsertJob({
        source: 'freehire', sourceId: `w-${++n}`, title: `Receptionist ${n}`, company: `Studio ${n}`, location: s.location,
        url: `https://example.com/w/${n}`, description: s.description ?? ITALIAN,
      }).row;
      if (s.facts) db.saveFacts(job.id, s.facts, 5);
      db.createMatch(job.id, P, 'w', null);
      db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, user_state = 'hidden' WHERE job_id = ? AND profile_id = ?`)
        .run(40 + n, job.id, P);
      return job.id;
    };
    seed({ location: 'Borgonuovo (XX)' });
    seed({ location: 'Borgonuovo (XX)', facts: facts({ workMode: 'sede', languages: [need('en', true)] }) });
    seed({ location: 'Borgonuovo (XX)', facts: facts({ workMode: 'ibrido', languages: [need('en')] }) });
    seed({ location: 'Da remoto · Italia', facts: facts({ languages: [need('de')] }) });
    seed({ location: 'Da remoto · Europe', description: ENGLISH });
    seed({ location: 'Barcelona, Spain', facts: facts({ workMode: 'sede', languages: [need('es')] }) });

    const page = (w: WorkFilters) => db.listArchive(P, { bucket: 'hidden', sort: 'score', work: w, offset: 0, limit: 100 });
    const all = page(work({})).matches;
    assert.equal(all.length, n);
    const ids = (list: { jobId: string }[]) => list.map((m) => m.jobId);
    const browser = (w: WorkFilters) => {
      const f: Filters = {
        bucket: 'hidden', sort: 'score', since: null, minScore: 0, track: 'all', place: 'all', query: '', hideFluff: false, maxKm: 0, ...w,
      };
      return ids(filterMatches(all, f).list);
    };
    for (const mode of MODE_FILTERS) {
      for (const country of COUNTRY_FILTERS) {
        for (const lang of LANGUAGE_FILTERS) {
          const w = { mode, country, lang };
          const server = page(w);
          assert.deepEqual(ids(server.matches), browser(w), JSON.stringify(w));
          assert.equal(server.total, server.matches.length, JSON.stringify(w));
        }
      }
    }
    // A few by hand
    const which = (w: Partial<WorkFilters>) => ids(page(work(w)).matches).map((id) => Number(id.split('-')[1])).sort();
    assert.deepEqual(which({ mode: 'flessibile' }), [3, 4, 5]);
    assert.deepEqual(which({ mode: 'sede' }), [1, 2, 6]);
    assert.deepEqual(which({ country: 'estero' }), [5, 6]);
    assert.deepEqual(which({ lang: 'italiano' }), [1, 2]);
    assert.deepEqual(which({ lang: 'en' }), [2, 3, 5]);
    assert.deepEqual(which({ mode: 'remoto', country: 'italia' }), [4]);
  });
});
