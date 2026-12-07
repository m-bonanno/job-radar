import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SORTS } from '../../../shared/rules.ts';
import type { JobFacts } from '../../../shared/types.ts';
import { filterMatches } from '../../web/src/lib/matches.ts';
import { filters } from '../../web/test/fixtures.ts';

// The archive is sorted in SQL (listArchive); every order must be the one the web UI gives the same postings
// (lib/matches.ts, tested in apps/web/test/matches.test.ts)

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});

describe('the archive orders', () => {
  it('sort in SQL exactly as the browser sorts the same postings', async () => {
    const db = await import('../src/db.ts');
    const P = 'sorting';
    let n = 0;
    const seed = (s: { facts?: JobFacts; salary?: string; roles?: string[]; km?: number; posted?: string }) => {
      const job = db.upsertJob({
        source: 'freehire', sourceId: `s-${++n}`, title: `Segretario/a ${n}`, company: `Ditta ${n}`, location: 'Borgonuovo (XX)',
        url: `https://example.com/s/${n}`, salary: s.salary, postedAt: s.posted ?? `2026-11-${10 + (n * 7) % 20}T08:00:00.000Z`, // all different: «recent» has no ties
      }).row;
      if (s.facts) db.saveFacts(job.id, s.facts, 3);
      db.createMatch(job.id, P, 's', null);
      // Scores are all different: the tie-breaks beyond the score are not what is tested here
      db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, user_state = 'hidden', roles = ? WHERE job_id = ? AND profile_id = ?`)
        .run(30 + n * 3, s.roles ? JSON.stringify(s.roles) : null, job.id, P);
      if (s.km !== undefined) db.setDistance(job.id, P, s.km, false);
      return job.id;
    };
    const month = (min: number, max: number) => facts({ pay: { min, max, period: 'month', net: false } });
    seed({ salary: '9,50 €/ora lordi', km: 3 });
    seed({ facts: month(1300, 1500), km: 12 });
    seed({ salary: 'RAL 30k', km: 0.4 });
    seed({ facts: facts({ pay: { min: 1400, max: 1400, period: 'month', net: true } }), km: 3 });
    seed({});
    seed({ salary: 'RAL 24k', km: 12 });
    seed({ facts: facts({ ccnl: 'Commercio', level: '4' }), roles: ['Segretario/a'], km: 1 });
    seed({ salary: 'RAL 30k' });
    seed({ salary: 'RAL 38k', km: 7 });

    const page = (sort: (typeof SORTS)[number], offset = 0, limit = 100) =>
      db.listArchive(P, { bucket: 'hidden', sort, offset, limit }).matches;
    const everything = page('score');
    assert.equal(everything.length, n);
    for (const sort of SORTS) {
      const server = page(sort).map((m) => m.jobId);
      const browser = filterMatches(everything, filters({ bucket: 'hidden', sort })).list.map((m) => m.jobId);
      assert.deepEqual(server, browser, sort);
      // A page is a slice of the same order
      assert.deepEqual([...page(sort, 0, 4), ...page(sort, 4, 4), ...page(sort, 8, 4)].map((m) => m.jobId), server, `${sort} by pages`);
    }
    // «Netto minimo» (#266): the postings that write less go after the others in «Più adatti prima», in SQL as in the browser
    for (const minNet of [1300, 2000]) {
      const server = db.listArchive(P, { bucket: 'hidden', sort: 'score', offset: 0, limit: 100, minNet }).matches.map((m) => m.jobId);
      const browser = filterMatches(everything, filters({ bucket: 'hidden', sort: 'score', minNet })).list.map((m) => m.jobId);
      assert.deepEqual(server, browser, `minNet ${minNet}`);
      // At 2.000 € the two «RAL 30k» go after the others (about 1.700 € a month in hand)
      if (minNet === 2000) assert.notDeepEqual(server, page('score').map((m) => m.jobId), 'minNet 2000 moves some');
    }
    // Sanity: the first and the last of each order are the ones expected
    const byPay = page('pay');
    assert.equal(byPay[0]!.salary, 'RAL 38k');
    const withPay = byPay.filter((m) => m.pay?.ral).length;
    assert.ok(withPay >= 5 && byPay.slice(withPay).every((m) => !m.pay?.ral));
    const byNear = page('near');
    assert.equal(byNear[0]!.distanceKm, 0.4);
    assert.ok(byNear.slice(-2).every((m) => m.distanceKm === null));
  });
});
