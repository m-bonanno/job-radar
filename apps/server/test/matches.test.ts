import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bucket, cardClock, deferredUntil, filterMatches, foldPublishers, listedWhole, summarize, type Filters } from '../../web/src/lib/matches.ts';
import { mergeList, upsert } from '../../web/src/lib/lists.ts';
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

describe('the lists over time', () => {
  const DAY = 86_400_000;
  const t = Date.parse('2026-12-02T10:00:00Z');
  const found = (days: number) => new Date(t - days * DAY).toISOString();

  it('moves a job from "Da vedere" to the archive when its days are up, at the time the list is worked out for', () => {
    const m = match({ jobId: 'aging', firstSeenAt: found(20) });
    assert.equal(bucket(m, t), 'inbox');
    assert.equal(bucket(m, t + 2 * DAY), 'old');
    assert.deepEqual(filterMatches([m], filters({ now: t })).list.map((x) => x.jobId), ['aging']);
    assert.deepEqual(filterMatches([m], filters({ now: t + 2 * DAY })).list, []);
    assert.deepEqual(filterMatches([m], filters({ bucket: 'old', now: t + 2 * DAY })).list.map((x) => x.jobId), ['aging']);
    assert.equal(summarize([m], 75, 50, t + 2 * DAY).great + summarize([m], 75, 50, t + 2 * DAY).sent, 0);
  });

  it('keeps sent, saved and applied jobs in the lists held whole only while they belong there', () => {
    assert.ok(listedWhole(match({ firstSeenAt: found(1) }), t));
    assert.ok(!listedWhole(match({ firstSeenAt: found(30), notifiedAt: found(30) }), t));
    assert.ok(listedWhole(match({ firstSeenAt: found(80), userState: 'saved' }), t));
    assert.ok(listedWhole(match({ firstSeenAt: found(80), userState: 'applied' }), t));
    assert.ok(!listedWhole(match({ firstSeenAt: found(1), userState: 'hidden' }), t));
    assert.ok(!listedWhole(match({ firstSeenAt: found(1), status: 'filtered' }), t));
  });

  it('stops showing a retry time once it has passed', () => {
    const m = match({ status: 'pending', retryAfter: new Date(t + 5 * 60_000).toISOString() });
    assert.ok(deferredUntil(m, t));
    assert.equal(deferredUntil(m, t + 10 * 60_000), undefined);
    assert.notEqual(cardClock(m, t), cardClock(m, t + 10 * 60_000));
  });

  it('keeps a posting opened in this visit in "Da vedere" when its days run out meanwhile', () => {
    const opened = match({ jobId: 'opened', firstSeenAt: found(20) });
    const other = match({ jobId: 'other', firstSeenAt: found(20) });
    const later = t + 2 * DAY;
    const keep = new Set(['opened']);
    assert.deepEqual(filterMatches([opened, other], filters({ keep, now: later })).list.map((m) => m.jobId), ['opened']);
    // Hidden meanwhile: it leaves, as before
    assert.equal(filterMatches([{ ...opened, userState: 'hidden' }], filters({ keep, now: later })).list.length, 0);
  });

  it('redraws a card on a tick only when its time text changes', () => {
    const hoursOld = match({ firstSeenAt: new Date(t - 5 * 3_600_000).toISOString() });
    assert.equal(cardClock(hoursOld, t), cardClock(hoursOld, t + 60_000));
    const fresh = match({ firstSeenAt: new Date(t - 5 * 60_000).toISOString() });
    assert.notEqual(cardClock(fresh, t), cardClock(fresh, t + 60_000));
  });
});

describe('keeping the list in step with the server', () => {
  it('adds a job that now belongs to the list (saved from the archive) and leaves out one that does not', () => {
    const inList = match({ jobId: 'a' });
    const oldJob = { firstSeenAt: new Date(Date.now() - 40 * 86_400_000).toISOString() };
    const saved = match({ jobId: 'b', userState: 'saved', ...oldJob });
    assert.deepEqual(upsert([inList], saved).map((m) => m.jobId), ['a', 'b']);
    assert.deepEqual(upsert([inList], match({ jobId: 'c', userState: 'hidden' })).map((m) => m.jobId), ['a']);
    assert.deepEqual(upsert([inList], match({ jobId: 'd', ...oldJob })).map((m) => m.jobId), ['a']);
    // Already there: replaced in place, whatever its list now
    const hidden = match({ jobId: 'a', userState: 'hidden' });
    assert.equal(upsert([inList, saved], hidden)[0], hidden);
  });

  it('keeps what the user changed while the list was on its way, also a job put back from the archive', () => {
    const startedAt = Date.now() - 1000;
    const a = match({ jobId: 'a' });
    const savedHere = match({ jobId: 'b', userState: 'saved' });
    const restored = match({ jobId: 'c' });
    const stale = match({ jobId: 'b' });
    const touched = new Map([['p|b', Date.now()], ['p|c', Date.now()]]);
    const merged = mergeList([a, savedHere, restored], [{ ...a }, stale], startedAt, touched);
    assert.deepEqual(merged.map((m) => m.jobId), ['a', 'b', 'c']);
    assert.equal(merged[0], a); // unchanged: the same object, its card doesn't redraw
    assert.equal(merged[1], savedHere);
    // Changed before the request left: the server's answer wins, and a job it left out goes
    assert.deepEqual(mergeList([a, restored], [a], startedAt, new Map([['p|c', startedAt - 1]])).map((m) => m.jobId), ['a']);
  });

  it('holds on to a posting opened in this visit that the server filed in the archive meanwhile', () => {
    const a = match({ jobId: 'a' });
    const opened = match({ jobId: 'opened', firstSeenAt: new Date(Date.now() - 22 * 86_400_000).toISOString() });
    const merged = mergeList([a, opened], [a], Date.now(), new Map(), Date.now(), new Set(['opened']));
    assert.deepEqual(merged.map((m) => m.jobId), ['a', 'opened']);
    assert.deepEqual(mergeList([a, opened], [a], Date.now(), new Map()).map((m) => m.jobId), ['a']);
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
