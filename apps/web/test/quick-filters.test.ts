import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { payView } from '../../../shared/pay.ts';
import { filterMatches, quickCounts } from '../src/lib/matches.ts';
import { filters, match } from './fixtures.ts';

// «Indirizzo preciso», «Nome dell'azienda», «Stipendio indicato», «Con le tue stelle», «Senza stelle» and «Più stelle prima» in the
// lists of the web UI (lib/matches.ts). The rules
// (shared/rules.ts) and the archive the server pages in SQL, which must agree with these lists on every posting,
// are tested with the server (apps/server/test/quick-filters.test.ts)

const ids = (list: { jobId: string }[]) => list.map((m) => m.jobId).sort();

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
    assert.deepEqual(quickCounts(list, filters()), { address: 2, employer: 2, pay: 2, rated: 0, unrated: 5 });
    assert.deepEqual(quickCounts(list, filters({ quick: ['address'] })), { address: 2, employer: 1, pay: 1, rated: 0, unrated: 2 });
    assert.deepEqual(quickCounts(list, filters({ quick: ['employer'], track: 'retail' })), { address: 0, employer: 1, pay: 0, rated: 0, unrated: 1 });
    // A posting opened in this visit stays in the list under the score filter, and is counted
    assert.deepEqual(quickCounts(list, filters({ keep: new Set(['low']) })), { address: 3, employer: 3, pay: 2, rated: 0, unrated: 6 });
  });
});

describe('«Con le tue stelle», «Senza stelle» and «Più stelle prima»', () => {
  const rating = (stars: number | null) => ({ stars, reasons: [], note: '', at: '2026-12-01T10:00:00Z' });
  const list = [
    match({ jobId: 'five', score: 60, rating: rating(5) }),
    match({ jobId: 'two', score: 95, rating: rating(2) }),
    match({ jobId: 'none-high', score: 90 }),
    match({ jobId: 'none-low', score: 70 }),
    // Hidden once and put back: the weak «no» alone is no stars
    match({ jobId: 'weak-no', score: 85, rating: rating(null) }),
    // Not scored yet: folded under the list, nothing to rate
    match({ jobId: 'waiting', status: 'pending', score: null }),
  ];
  const order = (l: { jobId: string }[]) => l.map((m) => m.jobId);

  it('keep the postings you rated, or the scored ones still to rate', () => {
    assert.deepEqual(ids(filterMatches(list, filters({ quick: ['rated'] })).list), ['five', 'two']);
    assert.deepEqual(ids(filterMatches(list, filters({ quick: ['unrated'] })).list), ['none-high', 'none-low', 'weak-no']);
    // In Salvati too
    const saved = list.map((m) => ({ ...m, userState: 'saved' as const }));
    assert.deepEqual(ids(filterMatches(saved, filters({ bucket: 'saved', quick: ['rated'] })).list), ['five', 'two']);
  });

  it('count, while one is on, what the other would show', () => {
    const counts = quickCounts(list, filters({ quick: ['rated'] }));
    assert.deepEqual([counts.rated, counts.unrated], [2, 3]);
    const other = quickCounts(list, filters({ quick: ['unrated'] }));
    assert.deepEqual([other.rated, other.unrated], [2, 3]);
  });

  it('sort by your stars, the most first; the same stars, or none, as «Più adatti prima»', () => {
    assert.deepEqual(order(filterMatches(list, filters({ sort: 'stars' })).list), ['five', 'two', 'none-high', 'weak-no', 'none-low']);
    assert.deepEqual(order(filterMatches(list, filters({ sort: 'score' })).list), ['two', 'none-high', 'weak-no', 'none-low', 'five']);
  });
});
