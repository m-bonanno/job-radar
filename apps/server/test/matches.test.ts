import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterMatches, foldPublishers, type Filters } from '../../web/src/lib/matches.ts';
import type { Match } from '../../../shared/types.ts';

// The list logic of the web UI ("Da vedere"): pure functions, tested here with the server's tests

const now = new Date().toISOString();
const match = (m: Partial<Match>): Match => ({
  jobId: 'j1', profileId: 'p', source: 'freehire', title: 'Segretario/a', company: 'Rossi srl', location: 'Rho',
  url: 'https://example.com/1', postedAt: null, salary: null, contract: null, firstSeenAt: now, status: 'scored',
  filterReason: null, score: 80, track: 'main', reasons: [], redFlags: [], error: null, userState: 'new', application: null,
  notifiedAt: null, trust: 75, trustNotes: [], companyAddress: null, employer: 'Rossi srl', publisher: null, employerAbout: null,
  companyAbout: null, companySite: null, companyWiki: null, companyBraveAt: null, companyPostings: 1, telegramMessageId: null, retryAfter: null,
  roles: [], facts: null, pay: null, distanceKm: null, distancePrecise: false, workAddress: null, workSource: 'area',
  busMinutes: null, busApprox: false, partTime: false, excerpt: false, ...m,
});
const filters = (f: Partial<Filters> = {}): Filters => ({
  bucket: 'inbox', sort: 'score', since: null, minScore: 50, track: 'all', place: 'all', query: '', hideFluff: true, maxKm: 0, ...f,
});

describe('filterMatches', () => {
  it('keeps a job sent to Telegram visible even when a rescore put it under the filters', () => {
    const sent = match({ jobId: 'sent', score: 40, trust: 30, notifiedAt: now });
    const low = match({ jobId: 'low', score: 40 });
    const r = filterMatches([sent, low], filters());
    assert.deepEqual(r.list.map((m) => m.jobId), ['sent']);
    assert.equal(r.hiddenByScore, 1);
  });

  it('lists only the jobs sent to Telegram on request', () => {
    const r = filterMatches([match({ jobId: 'a', notifiedAt: now }), match({ jobId: 'b' })], filters({ sentOnly: true }));
    assert.deepEqual(r.list.map((m) => m.jobId), ['a']);
  });

  it('puts the posting that names its employer first when the scores are equal', () => {
    const anonymous = match({ jobId: 'anon', employer: null, publisher: 'Agenzia', employerAbout: 'negozio in centro' });
    const named = match({ jobId: 'named' });
    assert.deepEqual(filterMatches([anonymous, named], filters()).list.map((m) => m.jobId), ['named', 'anon']);
  });

  it('hides suspicious postings by default and counts them', () => {
    const r = filterMatches([match({ jobId: 'x', trust: 20 })], filters());
    assert.equal(r.list.length, 0);
    assert.equal(r.hiddenFluff, 1);
  });

  it('keeps a posting opened in this visit when its new score or trust is under the filters', () => {
    const opened = match({ jobId: 'opened', score: 30, trust: 20 });
    const other = match({ jobId: 'other', score: 30 });
    const r = filterMatches([opened, other], filters({ keep: new Set(['opened']) }));
    assert.deepEqual(r.list.map((m) => m.jobId), ['opened']);
    assert.equal(r.hiddenByScore, 1);
    // Only the score and trust filters: another tab or the search still leave it out
    assert.equal(filterMatches([opened], filters({ keep: new Set(['opened']), query: 'magazziniere' })).list.length, 0);
    assert.equal(filterMatches([match({ jobId: 'opened', userState: 'hidden' })], filters({ keep: new Set(['opened']) })).list.length, 0);
  });
});

describe('foldPublishers', () => {
  it('folds the anonymous postings of one publisher under its best one, unless unfolded', () => {
    const anon = (id: string) => match({ jobId: id, employer: null, publisher: 'Atlas', employerAbout: 'negozio' });
    const list = [anon('a1'), match({ jobId: 'named' }), anon('a2'), anon('a3')];
    const folded = foldPublishers(list, new Set());
    assert.deepEqual(folded.map((i) => i.m.jobId), ['a1', 'named']);
    assert.equal(folded[0]!.more?.count, 2);
    assert.equal(foldPublishers(list, new Set(['atlas'])).length, 4);
  });
});
