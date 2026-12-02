import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bucket, cardClock, deferredUntil, filterMatches, foldPublishers, isGreat, listedWhole, summarize, tabCounts, unfoldPending,
  type Filters,
} from '../../web/src/lib/matches.ts';
import { mergeList, upsert } from '../../web/src/lib/lists.ts';
import type { Match } from '../../../shared/types.ts';

// The list logic of the web UI ("Da vedere"): pure functions, tested here with the server's tests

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

describe('filterMatches', () => {
  it('filters a job sent to Telegram like any other, but finds it with the search or «arrivati su Telegram»', () => {
    const sent = match({ jobId: 'sent', title: 'Segretario/a di studio', score: 40, trust: 30, notifiedAt: now });
    const low = match({ jobId: 'low', score: 40 });
    const r = filterMatches([sent, low], filters());
    assert.deepEqual(r.list, []);
    assert.equal(r.hiddenByScore, 2);
    assert.deepEqual(filterMatches([sent, low], filters({ sentOnly: true })).list.map((m) => m.jobId), ['sent']);
    assert.deepEqual(filterMatches([sent, low], filters({ query: 'studio' })).list.map((m) => m.jobId), ['sent']);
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

describe('what "Da vedere" shows first', () => {
  const t = Date.parse('2026-12-02T10:00:00Z');
  const at = (hours: number) => new Date(t - hours * 3_600_000).toISOString();
  const since = at(5);
  const ids = (list: Match[]) => list.map((m) => m.jobId);

  it('folds the postings in valutazione out of the cards, the count and the new ones, after the list', () => {
    const list = [
      match({ jobId: 'waiting-new', status: 'pending', score: null, trust: null, firstSeenAt: at(1) }),
      match({ jobId: 'deferred', status: 'pending', score: null, trust: null, firstSeenAt: at(2), retryAfter: at(-1) }),
      match({ jobId: 'good-new', score: 70, firstSeenAt: at(2) }),
      match({ jobId: 'great-old', score: 90, firstSeenAt: at(30) }),
      match({ jobId: 'fair-old', score: 60, firstSeenAt: at(20) }),
      match({ jobId: 'error', status: 'error', score: null, trust: null, firstSeenAt: at(25) }),
    ];
    const r = filterMatches(list, filters({ since, now: t }));
    // New since the last visit first, then by score; postings that failed to score last
    assert.deepEqual(ids(r.list), ['good-new', 'great-old', 'fair-old', 'error']);
    assert.equal(r.fresh, 1);
    assert.deepEqual(ids(r.pending), ['waiting-new', 'deferred']);
    // By date the same: the newest posting in valutazione is still not on top
    assert.deepEqual(ids(filterMatches(list, filters({ since, sort: 'recent', now: t })).list)[0], 'good-new');
  });

  it('keeps in view a posting in valutazione opened in this visit or added by hand, and folds the rest', () => {
    const opened = match({ jobId: 'opened', status: 'pending', score: null, firstSeenAt: at(2) });
    const other = match({ jobId: 'other', status: 'pending', score: null, firstSeenAt: at(1) });
    const kept = new Set(['opened']);
    const r = filterMatches([opened, other], filters({ keep: kept, now: t }));
    assert.deepEqual(r.list, []);
    assert.deepEqual(ids(r.pending), ['other', 'opened']);
    assert.deepEqual(unfoldPending(r.pending, kept, false), { shown: [opened], folded: 1 });
    assert.deepEqual(unfoldPending(r.pending, kept, true), { shown: r.pending, folded: 2 });
    assert.deepEqual(unfoldPending(r.pending, new Set(), false), { shown: [], folded: 2 });
    // Saved: in Salvati with the others, never folded
    const saved = match({ jobId: 'saved', status: 'pending', score: null, userState: 'saved' });
    assert.deepEqual(ids(filterMatches([saved], filters({ bucket: 'saved', now: t })).list), ['saved']);
  });

  it('never gives a suspicious posting the strong button, nor counts it as «molto adatto»', () => {
    const great = match({ jobId: 'great', score: 90, trust: 75 });
    const suspicious = match({ jobId: 'suspicious', score: 90, trust: 20 });
    const unjudged = match({ jobId: 'unjudged', score: 90, trust: null });
    assert.ok(isGreat(great));
    assert.ok(!isGreat(suspicious));
    assert.ok(isGreat(unjudged));
    assert.ok(!isGreat(match({ status: 'pending', score: null })));
    assert.equal(summarize([great, suspicious, unjudged], 50, true, t).great, 2);
  });

  it('counts as new in the last day only the postings already scored above the score filter', () => {
    const list = [
      match({ jobId: 'a', score: 80, firstSeenAt: at(2) }),
      match({ jobId: 'b', score: 30, firstSeenAt: at(2) }),
      match({ jobId: 'c', status: 'pending', score: null, firstSeenAt: at(1) }),
      match({ jobId: 'd', score: 80, firstSeenAt: at(30) }),
    ];
    assert.equal(summarize(list, 50, true, t).today, 1);
  });

  it('counts only what the list shows: suspicious postings too only once they are shown', () => {
    const list = [
      match({ jobId: 'great', score: 90, firstSeenAt: at(2) }),
      match({ jobId: 'unnamed', score: 80, trust: 60, anonymous: true, firstSeenAt: at(2) }),
      match({ jobId: 'suspicious', score: 80, trust: 30, firstSeenAt: at(2) }),
    ];
    const shown = (hideFluff: boolean) => filterMatches(list, filters({ hideFluff, now: t })).list.length;
    assert.deepEqual(summarize(list, 50, true, t), { great: 2, today: shown(true), sent: 0 });
    assert.equal(shown(true), 2);
    assert.deepEqual(summarize(list, 50, false, t), { great: 2, today: shown(false), sent: 0 });
    assert.equal(shown(false), 3);
    // Under the score filter: neither among the very good ones nor the new ones
    assert.deepEqual(summarize(list, 85, true, t), { great: 1, today: 1, sent: 0 });
  });
});

describe('tabCounts', () => {
  const t = Date.parse('2026-12-02T10:00:00Z');
  const sent = (days: number, stage: 'sent' | 'reply' = 'sent') =>
    ({ at: new Date(t - days * 86_400_000).toISOString(), stage, notes: '', remindedAt: null });

  it('counts the saved jobs, the applications and the ones to follow up', () => {
    const list = [
      match({ jobId: 'n' }),
      match({ jobId: 's1', userState: 'saved' }),
      match({ jobId: 's2', userState: 'saved', status: 'pending', score: null }),
      match({ jobId: 'a1', userState: 'applied', application: sent(2) }),
      match({ jobId: 'a2', userState: 'applied', application: sent(9) }),
      match({ jobId: 'a3', userState: 'applied', application: sent(12, 'reply') }),
      match({ jobId: 'h', userState: 'hidden' }),
    ];
    assert.deepEqual(tabCounts(list, 7, t), { saved: 2, applied: 3, due: 1 });
    // Follow-ups switched off in the profile
    assert.equal(tabCounts(list, 0, t).due, 0);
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
    assert.equal(summarize([m], 50, true, t + 2 * DAY).great + summarize([m], 50, true, t + 2 * DAY).sent, 0);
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
