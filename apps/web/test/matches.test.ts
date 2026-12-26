import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applicationTag, arrivedText, bucket, cardClock, cardCompany, dateOf, deferredUntil, emptyInbox, filterMatches, firstCards, firstChoices, foldPublishers, hiddenOf,
  hiddenToggles, hiddenWords, inboxCount, isGreat, listedWhole, listHeadline, order, placeOf, revealed, scoreErrorText, stagesText, statusTag, summarize, tabCounts,
  travelOf, trusted, unfoldPending, unnarrowed,
} from '../src/lib/matches.ts';
import { keyOf, mergeList, reuse, upsert } from '../src/lib/lists.ts';
import { TRUST_MIN } from '../../../shared/rules.ts';
import { CLAUDE_REFUSED, CLOUD_REFUSED } from '../../../shared/cloudAi.ts';
import type { Activity, Match } from '../../../shared/types.ts';
import { filters, match } from './fixtures.ts';

// The list logic of the web UI ("Da vedere")

const now = new Date().toISOString();

describe('filterMatches', () => {
  it('filters a job sent to Telegram like any other, but finds it with «Su Telegram»', () => {
    const sent = match({ jobId: 'sent', title: 'Segretario/a di studio', score: 40, trust: 30, notifiedAt: now });
    const low = match({ jobId: 'low', score: 40 });
    const r = filterMatches([sent, low], filters());
    assert.deepEqual(r.list, []);
    assert.equal(hiddenOf(r), 2);
    assert.deepEqual(filterMatches([sent, low], filters({ sentOnly: true })).list.map((m) => m.jobId), ['sent']);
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

  it('counts apart what each of the two filters hides alone, so each «mostra» adds what it says (#310)', () => {
    const list = [
      match({ jobId: 'good' }), match({ jobId: 'low', score: 30 }), match({ jobId: 'lower', score: 10 }), match({ jobId: 'doubtful', trust: 20 }),
      match({ jobId: 'both', score: 30, trust: 20 }),
    ];
    const r = filterMatches(list, filters());
    assert.deepEqual([r.list.length, r.hiddenByScore, r.hiddenFluff, r.hiddenBoth], [1, 2, 1, 1]);
    const shown = (f: Parameters<typeof filters>[0]) => filterMatches(list, filters(f)).list.length;
    assert.equal(shown({ minScore: 0 }), 1 + r.hiddenByScore);
    assert.equal(shown({ hideFluff: false }), 1 + r.hiddenFluff);
    assert.equal(shown(revealed({ minScore: 50, hideFluff: true }, r)), 1 + hiddenOf(r));
  });

  it('hides again from the same button, with the number it showed; the title\'s and the button\'s make the list', () => {
    const list = [
      match({ jobId: 'good' }), match({ jobId: 'fair', score: 60 }), match({ jobId: 'low', score: 30 }), match({ jobId: 'lower', score: 10 }),
      match({ jobId: 'doubtful', trust: 20 }), match({ jobId: 'both', score: 30, trust: 20 }),
    ];
    const toggles = (f: Parameters<typeof filters>[0], floor = 50) => hiddenToggles(list, filters(f), floor);
    const { low, fluff } = toggles({});
    assert.deepEqual([low, fluff], [{ n: 2, shown: false }, { n: 1, shown: false }]);
    assert.deepEqual(toggles({ minScore: 0 }).low, { n: 2, shown: true });
    assert.equal(filterMatches(list, filters({ minScore: 0 })).list.length, inboxCount(list, false) + low.n);
    assert.deepEqual(toggles({ hideFluff: false }).fluff, { n: 1, shown: true });
    // With the other ones shown, also those that are both: what the press takes away
    const all = toggles({ minScore: 0, hideFluff: false });
    assert.deepEqual([all.low.n, all.fluff.n], [3, 2]);
    // Back to the minimum chosen before (the one under it goes too), or to the usual one from a lower one
    assert.deepEqual([toggles({ minScore: 70 }, 70).low, toggles({ minScore: 0 }, 70).low], [{ n: 3, shown: false }, { n: 3, shown: true }]);
    assert.deepEqual(toggles({ minScore: 20 }).low, { n: 2, shown: true });
  });

  it('«Mostrali» takes off only the filter that hides something (#310)', () => {
    const f = { minScore: 50, hideFluff: true };
    const after = (m: Partial<Match>) => revealed(f, filterMatches([match(m)], filters()));
    assert.deepEqual(after({ score: 30 }), { minScore: 0, hideFluff: true });
    assert.deepEqual(after({ trust: 20 }), { minScore: 50, hideFluff: false });
    assert.deepEqual(after({ score: 30, trust: 20 }), { minScore: 0, hideFluff: false });
    // Shown already: they stay shown
    assert.deepEqual(revealed({ minScore: 50, hideFluff: false }, filterMatches([match({ score: 30 })], filters())), { minScore: 0, hideFluff: false });
  });

  it('keeps a posting opened in this visit when its new score or trust is under the filters', () => {
    const opened = match({ jobId: 'opened', score: 30, trust: 20 });
    const other = match({ jobId: 'other', score: 30 });
    const r = filterMatches([opened, other], filters({ keep: new Set(['opened']) }));
    assert.deepEqual(r.list.map((m) => m.jobId), ['opened']);
    assert.equal(r.hiddenByScore, 1);
    // Only the score and trust filters: another tab still leaves it out
    assert.equal(filterMatches([match({ jobId: 'opened', userState: 'hidden' })], filters({ keep: new Set(['opened']) })).list.length, 0);
  });

  it('keeps only the chosen track and town', () => {
    const list = [
      match({ jobId: 'office-rho', location: 'Rho, Lombardia, Italia' }),
      match({ jobId: 'shop-rho', track: 'retail', location: 'Rho (MI)' }),
      match({ jobId: 'shop-milano', track: 'retail', location: 'Milano' }),
    ];
    const ids = (f: Parameters<typeof filters>[0]) => filterMatches(list, filters(f)).list.map((m) => m.jobId).sort();
    assert.deepEqual(ids({ track: 'retail' }), ['shop-milano', 'shop-rho']);
    assert.deepEqual(ids({ place: 'Rho' }), ['office-rho', 'shop-rho']);
    assert.deepEqual(ids({ track: 'retail', place: 'Rho' }), ['shop-rho']);
  });

  it('leaves out the jobs farther than the distance chosen, never one whose distance is unknown', () => {
    const list = [
      match({ jobId: 'near', distanceKm: 4 }), match({ jobId: 'far', distanceKm: 31 }), match({ jobId: 'unknown', distanceKm: null }),
    ];
    assert.deepEqual(filterMatches(list, filters({ maxKm: 10 })).list.map((m) => m.jobId).sort(), ['near', 'unknown']);
    // 0: any distance
    assert.equal(filterMatches(list, filters({ maxKm: 0 })).list.length, 3);
  });

  it('keeps only the jobs done the way, in the country and with the languages chosen', () => {
    const asks = (lang: 'en' | 'de', plus = false): Match['facts'] => ({
      pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [],
      languages: [{ lang, level: null, plus }],
    });
    const list = [
      match({ jobId: 'office' }),
      match({ jobId: 'hybrid', workMode: 'ibrido', facts: asks('en', true) }),
      match({ jobId: 'remote-it', workMode: 'remoto', country: 'Italia', facts: asks('de') }),
      match({ jobId: 'remote-eu', workMode: 'remoto', country: 'Europa', language: 'en' }),
    ];
    const ids = (f: Parameters<typeof filters>[0]) => filterMatches(list, filters(f)).list.map((m) => m.jobId).sort();
    assert.deepEqual(ids({ mode: 'flessibile' }), ['hybrid', 'remote-eu', 'remote-it']);
    assert.deepEqual(ids({ mode: 'sede' }), ['office']);
    assert.deepEqual(ids({ country: 'estero' }), ['remote-eu']);
    assert.deepEqual(ids({ lang: 'italiano' }), ['hybrid', 'office']);
    assert.deepEqual(ids({ lang: 'en' }), ['hybrid', 'remote-eu']);
    assert.deepEqual(ids({ mode: 'remoto', country: 'italia', lang: 'de' }), ['remote-it']);
    // Left out: any
    assert.equal(ids({}).length, 4);
  });
});

describe('the order of a list', () => {
  const t = Date.parse('2026-12-02T10:00:00Z');
  const ids = (list: Match[]) => list.map((m) => m.jobId);

  it('puts the scored jobs first by score, then the ones still waiting, then the ones that failed', () => {
    assert.ok(order(match({ score: 10 })) > order(match({ status: 'pending', score: null })));
    assert.ok(order(match({ score: 91 })) > order(match({ score: 90 })));
    assert.ok(order(match({ status: 'pending', score: null })) > order(match({ status: 'error', score: null })));
  });

  it('by date, takes the date the posting was published, else the day it was found', () => {
    const list = [
      match({ jobId: 'posted-old', score: 90, postedAt: '2026-11-30T09:00:00.000Z', firstSeenAt: '2026-12-02T08:00:00.000Z' }),
      match({ jobId: 'found', score: 60, postedAt: null, firstSeenAt: '2026-12-01T09:00:00.000Z' }),
      match({ jobId: 'posted-new', score: 70, postedAt: '2026-12-02T09:00:00.000Z', firstSeenAt: '2026-12-02T09:30:00.000Z' }),
    ];
    assert.equal(dateOf(list[0]!), '2026-11-30T09:00:00.000Z');
    assert.equal(dateOf(list[1]!), '2026-12-01T09:00:00.000Z');
    assert.deepEqual(ids(filterMatches(list, filters({ sort: 'recent', now: t })).list), ['posted-new', 'found', 'posted-old']);
    assert.deepEqual(ids(filterMatches(list, filters({ sort: 'score', now: t })).list), ['posted-old', 'posted-new', 'found']);
  });

  it('sorts by yearly pay, written or estimated alike, the jobs with none last and the better fit first among equals', () => {
    const pay = (ral: [number, number] | null) => ({ label: '', detail: '', estimated: false, ral, netMonthly: null, netDetail: null });
    const list = [
      match({ jobId: 'none-good', score: 95, pay: null }),
      match({ jobId: 'low', score: 90, pay: pay([20_000, 22_000]) }), // the middle is 21.000, as two others
      match({ jobId: 'high', score: 60, pay: pay([30_000, 36_000]) }),
      match({ jobId: 'estimate', score: 70, pay: { ...pay([24_000, 24_000]), estimated: true } }),
      // Net pay can't be turned into a gross figure: it counts as no pay
      match({ jobId: 'net', score: 80, pay: pay(null) }),
      match({ jobId: 'same-low-score', score: 50, pay: pay([21_000, 21_000]) }),
      match({ jobId: 'same-high-score', score: 85, pay: pay([20_500, 21_500]) }),
    ];
    assert.deepEqual(filterMatches(list, filters({ sort: 'pay', now: t })).list.map((m) => m.jobId),
      ['high', 'estimate', 'low', 'same-high-score', 'same-low-score', 'none-good', 'net']);
  });

  it('sorts by distance from home, the jobs with none (remote or place unknown) last, the better fit first among equals', () => {
    const list = [
      match({ jobId: 'remote', score: 99, distanceKm: null }),
      match({ jobId: 'far', score: 90, distanceKm: 18 }),
      match({ jobId: 'near-low', score: 55, distanceKm: 2.5 }),
      match({ jobId: 'near-high', score: 75, distanceKm: 2.5 }),
      match({ jobId: 'home', score: 60, distanceKm: 0 }),
    ];
    assert.deepEqual(filterMatches(list, filters({ sort: 'near', now: t })).list.map((m) => m.jobId),
      ['home', 'near-high', 'near-low', 'far', 'remote']);
  });

  it('lists the applications by the day they were sent, the latest first, whatever the sort', () => {
    const applied = (jobId: string, score: number, at: string) =>
      match({ jobId, score, userState: 'applied', application: { at, stage: 'sent', notes: '', remindedAt: null, remindAfter: null, interview: null } });
    const list = [applied('early', 95, '2026-11-20T10:00:00.000Z'), applied('late', 55, '2026-11-28T10:00:00.000Z')];
    for (const sort of ['score', 'recent', 'pay', 'near'] as const) {
      assert.deepEqual(ids(filterMatches(list, filters({ bucket: 'applied', sort, now: t })).list), ['late', 'early']);
    }
  });

  it('lists the applications to follow up first, and keeps one followed up in this visit with them', () => {
    const day = 86_400_000;
    const sent = (jobId: string, daysAgo: number, remindAfter: string | null = null) => match({
      jobId, userState: 'applied',
      application: { at: new Date(t - daysAgo * day).toISOString(), stage: 'sent', notes: '', remindedAt: null, remindAfter, interview: null },
    });
    const list = [sent('new', 1), sent('due', 10), sent('put-off', 12, new Date(t + 2 * day).toISOString()), sent('older-due', 20)];
    const order = (f: Partial<Parameters<typeof filters>[0]>) =>
      ids(filterMatches(list, filters({ bucket: 'applied', now: t, followUpDays: 7, ...f })).list);
    assert.deepEqual(order({}), ['due', 'older-due', 'new', 'put-off']);
    assert.deepEqual(order({ heldDue: new Set(['put-off']) }), ['due', 'put-off', 'older-due', 'new']);
  });
});

describe('a card', () => {
  it('names the town of the job, or says it is not given', () => {
    assert.equal(placeOf(match({ location: 'Rho, Lombardia, Italia' })), 'Rho');
    assert.equal(placeOf(match({ location: 'Sesto San Giovanni (MI)' })), 'Sesto San Giovanni');
    assert.equal(placeOf(match({ location: null })), 'Non indicata');
  });

  it('trusts a posting not judged yet, and one at the trust threshold', () => {
    assert.ok(trusted(match({ trust: null })));
    assert.ok(trusted(match({ trust: TRUST_MIN })));
    assert.ok(!trusted(match({ trust: TRUST_MIN - 1 })));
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

  it('never counts a suspicious posting as «molto adatto»', () => {
    const great = match({ jobId: 'great', score: 90, trust: 75 });
    const suspicious = match({ jobId: 'suspicious', score: 90, trust: 20 });
    const unjudged = match({ jobId: 'unjudged', score: 90, trust: null });
    assert.ok(isGreat(great));
    assert.ok(!isGreat(suspicious));
    assert.ok(isGreat(unjudged));
    assert.ok(!isGreat(match({ status: 'pending', score: null })));
    assert.equal(summarize([great, suspicious, unjudged], 50, true, t).great, 2);
  });

  it('says the last day as «arrivati», as «nuovi» is the word for new since the last visit (#248)', () => {
    assert.equal(arrivedText(7), '7 arrivati nelle ultime 24 ore');
    assert.equal(arrivedText(1), '1 arrivato nelle ultime 24 ore');
  });

  it('opens a list with what is in it and what needs you, and with its name when it is empty (#310)', () => {
    const none = { shown: 0, great: 0, saved: 0, applied: 0, due: 0 };
    assert.equal(listHeadline('inbox', { ...none, shown: 7, great: 5 }), '7 annunci da vedere, 5 molto adatti');
    assert.equal(listHeadline('inbox', { ...none, shown: 7, great: 5 }, true), '7 da vedere, 5 molto adatti', 'a narrow screen');
    assert.equal(listHeadline('inbox', { ...none, shown: 1, great: 1 }), '1 annuncio da vedere, 1 molto adatto');
    // Without an AI, or with none that good: the count alone
    assert.equal(listHeadline('inbox', { ...none, shown: 21 }), '21 annunci da vedere');
    assert.equal(listHeadline('saved', { ...none, saved: 1 }), '1 annuncio salvato');
    assert.equal(listHeadline('saved', { ...none, saved: 4 }), '4 annunci salvati');
    assert.equal(listHeadline('applied', { ...none, applied: 3, due: 1 }), '3 candidature, 1 da sollecitare');
    assert.equal(listHeadline('applied', { ...none, applied: 1 }), '1 candidatura');
    for (const [list, name] of [['inbox', 'Da vedere'], ['saved', 'Salvati'], ['applied', 'Candidature'], ['archive', 'Archivio']] as const) {
      assert.equal(listHeadline(list, none), name);
    }
  });

  it('says the applications by stage, only the stages there are (#310)', () => {
    const at = (stage?: NonNullable<Match['application']>['stage']) =>
      match({ userState: 'applied', application: stage ? { at: now, stage, notes: '', remindedAt: null, remindAfter: null, interview: null } : null });
    assert.deepEqual(stagesText([at(), at('sent'), at('interview'), at('no'), match({ userState: 'saved' })]),
      ['2 in attesa di risposta', '1 colloquio', '1 non andata']);
    assert.deepEqual(stagesText([]), []);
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
    ({ at: new Date(t - days * 86_400_000).toISOString(), stage, notes: '', remindedAt: null, remindAfter: null, interview: null });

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

  it('counts for «Da vedere» what the list shows as it opens, whatever is searched or filtered in it (#305)', () => {
    const at = new Date(t).toISOString();
    const list = [
      match({ jobId: 'good', score: 80, firstSeenAt: at }),
      match({ jobId: 'low', score: 20, firstSeenAt: at }),
      match({ jobId: 'unfit', status: 'filtered', score: null, firstSeenAt: at }),
      match({ jobId: 'waiting', status: 'pending', score: null, firstSeenAt: at }),
      match({ jobId: 'kept', userState: 'saved', score: 90, firstSeenAt: at }),
    ];
    assert.equal(inboxCount(list, false, t), filterMatches(list, filters({ now: t })).list.length);
    assert.equal(inboxCount(list, false, t), 1);
    // A profile with no AI: its postings wait for no score
    assert.equal(inboxCount(list, true, t), 2);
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
    // A last day to apply: «Candidati entro…» becomes «Ultimo giorno…» at midnight, on a page left open
    const days = match({ firstSeenAt: new Date(2026, 10, 1).toISOString(), applyBy: '2026-12-11' });
    const lateNight = new Date(2026, 11, 10, 23, 59, 30).getTime();
    assert.notEqual(cardClock(days, lateNight), cardClock(days, lateNight + 60_000));
    assert.equal(cardClock({ ...days, applyBy: null }, lateNight), cardClock({ ...days, applyBy: null }, lateNight + 60_000));
  });
});

describe('keeping the list in step with the server', () => {
  it('reuses the jobs that did not change, so their cards do not redraw, in the order of the new list', () => {
    const a = match({ jobId: 'a' });
    const b = match({ jobId: 'b' });
    const next = reuse([a, b], [{ ...b, score: 60 }, match({ jobId: 'c' }), { ...a }]);
    assert.deepEqual(next.map((m) => m.jobId), ['b', 'c', 'a']);
    assert.equal(next[2], a);
    assert.notEqual(next[0], b);
    assert.equal(next[0]!.score, 60);
    // The same posting in another profile is another job
    assert.equal(keyOf(a), 'p|a');
    assert.notEqual(reuse([a], [{ ...a, profileId: 'q' }])[0], a);
  });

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

describe('an application on its card (#313)', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  const applied = (application: Partial<NonNullable<Match['application']>>) =>
    match({ userState: 'applied', application: { at: '2026-12-11T09:00:00Z', stage: 'sent', notes: '', remindedAt: null, remindAfter: null, interview: null, ...application } });

  it('says how long it has waited, and in amber when it is time to follow it up', () => {
    assert.deepEqual(applicationTag(applied({}), 7, now), { text: 'Da sollecitare: inviata 9 giorni fa', tone: 'attention' });
    assert.deepEqual(applicationTag(applied({}), 14, now), { text: 'Inviata 9 giorni fa', tone: 'closed' });
    assert.equal(applicationTag(applied({ remindAfter: '2026-12-24T09:00:00Z' }), 7, now)?.text, 'Inviata 9 giorni fa', 'put off');
    assert.equal(applicationTag(applied({ at: '2026-12-20T09:00:00Z' }), 7, now)?.text, 'Inviata oggi');
    assert.equal(applicationTag(applied({ at: '2026-12-19T09:00:00Z' }), 7, now)?.text, 'Inviata ieri');
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    assert.equal(applicationTag(applied({ at: new Date(at(19, 18)).toISOString() }), 7, at(20, 9))?.text, 'Inviata ieri', 'less than a day before');
  });

  it('says what came of it, and nothing on a posting not applied for or put back', () => {
    assert.deepEqual(applicationTag(applied({ stage: 'interview' }), 7, now), { text: 'Colloquio fissato', tone: 'closed' });
    assert.equal(applicationTag(match({}), 7, now), null);
    assert.equal(applicationTag({ ...applied({}), userState: 'new' }, 7, now), null);
  });

  it('is drawn again as the days pass and when a reminder put off is due', () => {
    const later = (m: Match, ms: number) => cardClock({ ...m, postedAt: '2020-01-01T00:00:00Z' }, now + ms);
    assert.equal(later(applied({}), 0), later(applied({}), 60_000));
    assert.notEqual(later(applied({}), 0), later(applied({}), 86_400_000));
    const putOff = applied({ remindAfter: '2026-12-20T10:30:00Z' });
    assert.notEqual(later(putOff, 0), later(putOff, 3_600_000));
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
    // Opened in this visit, from its address or before they were folded: it keeps its place (#313)
    const kept = foldPublishers(list, new Set(), new Set(['a3']));
    assert.deepEqual(kept.map((i) => [i.m.jobId, i.more?.count]), [['a1', 1], ['named', undefined], ['a3', undefined]]);
  });
});

describe('a long list', () => {
  it('draws the first cards, and the postings opened in this visit wherever they are', () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ m: match({ jobId: `a${i}` }) }));
    const drawn = (limit: number, ...kept: string[]) => {
      const { cards, far } = firstCards(items, limit, new Set(kept));
      return [cards.length, ...far.map(({ m }) => m.jobId)];
    };
    assert.deepEqual([drawn(50), drawn(100), drawn(150)], [[50], [100], [120]]);
    assert.deepEqual([drawn(50, 'a110', 'a80', 'a3', 'elsewhere'), drawn(100, 'a110', 'a80')], [[50, 'a80', 'a110'], [100, 'a110']]);
  });

  it('draws what was on the page when others arrive above it, and what «Mostra» unfolds', () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ m: match({ jobId: `a${i}`, ...(i === 90 && { employer: null, publisher: 'Atlas' }) }) }));
    assert.equal(firstCards(items, 50, new Set(), new Set(['a20', 'a69', 'gone'])).cards.length, 70);
    const { cards, far } = firstCards(items, 50, new Set(), new Set(['a20']), new Set(['atlas']));
    assert.deepEqual([cards.length, far.map(({ m }) => m.jobId)], [50, ['a90']]);
  });
});

describe('an empty «Da vedere» (#159)', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  const activity = (a: Partial<Activity>): Activity => ({
    at: now, queue: { phase: 'idle', startedAt: null, done: 0, total: 0, ready: 0, etaMs: null }, waiting: [], searching: [],
    nextSearchAt: null, companies: null, transit: null, ...a,
  });

  it('says a search is running, as for a new profile', () => {
    const e = emptyInbox(activity({ searching: ['freehire'], nextSearchAt: '2026-12-05T11:00:00Z' }), now);
    assert.match(e.text, /Sto cercando annunci adesso/);
    assert.equal(e.noSource, false);
  });

  it('says when the next search is, or that it is about to start', () => {
    assert.match(emptyInbox(activity({ nextSearchAt: '2026-12-05T11:00:00Z' }), now).text, /Prossima ricerca alle \d\d:\d\d\.$/);
    assert.match(emptyInbox(activity({ nextSearchAt: '2026-12-05T10:00:30Z' }), now).text, /Prossima ricerca tra poco\.$/);
  });

  it('says no source is on, so nothing is searched', () => {
    const e = emptyInbox(activity({}), now);
    assert.equal(e.noSource, true);
    assert.match(e.text, /Nessuna fonte di annunci è accesa/);
  });

  it('only says there is nothing while the activity is not known yet', () => {
    assert.deepEqual(emptyInbox(undefined, now), { text: 'Nessun annuncio da vedere per ora.', noSource: false, hidden: false });
  });

  it('says first what the default filters hide, so the list isn\'t taken for empty (#248)', () => {
    const e = emptyInbox(activity({ nextSearchAt: '2026-12-05T11:00:00Z' }), now, { score: 12, fluff: 0 });
    assert.match(e.text, /^Nessun annuncio adatto per ora: 12 hanno un punteggio più basso\. Prossima ricerca alle \d\d:\d\d\.$/);
    assert.equal(e.hidden, true);
    assert.match(emptyInbox(activity({ searching: ['freehire'] }), now, { score: 0, fluff: 2 }).text,
      /^Nessun annuncio adatto per ora: 2 sembrano poco affidabili\. Sto cercando altri annunci adesso\.$/);
    assert.equal(emptyInbox(activity({}), now, { score: 1, fluff: 1 }).noSource, true);
    assert.equal(hiddenWords(1, 1), '1 ha un punteggio più basso e 1 sembra poco affidabile');
    assert.equal(hiddenWords(0, 0), null);
    assert.equal(emptyInbox(activity({}), now, { score: 0, fluff: 0 }).hidden, false);
  });
});

describe('a card\'s status tag and how far it is (#248)', () => {
  const t = new Date(2026, 11, 10, 12).getTime();

  it('is the one that stops you first: closed, maybe closed, the last day, then «Nuovo»', () => {
    const gone = { source: 'adzuna' as const, listedAt: null, missingSince: new Date(2026, 11, 8).toISOString() };
    assert.deepEqual(statusTag(match({ userState: 'expired', applyBy: '2026-12-05' }), t, true), {
      text: 'Scaduto il 5 dic', title: "L'annuncio accettava candidature fino al 5 dicembre", tone: 'closed', alsoNew: false,
      deadline: null,
    });
    const maybe = statusTag(match({ openCheck: gone, applyBy: '2026-12-24' }), t, true);
    assert.deepEqual([maybe?.text, maybe?.tone, maybe?.alsoNew], ['Forse scaduto', 'closed', true]);
    // A search can miss a posting still open: its last day to apply stays in view, after «Forse scaduto»
    assert.deepEqual([maybe?.deadline?.text, maybe?.deadline?.tone], ['Candidati entro il 24 dic', 'attention']);
    assert.equal(statusTag(match({ openCheck: gone, applyBy: '2026-12-10' }), t, false)?.deadline?.tone, 'urgent');
    assert.equal(statusTag(match({ openCheck: gone }), t, false)?.deadline, null);
    assert.equal(statusTag(match({ applyBy: '2026-12-24' }), t, false)?.deadline, null, 'the deadline is the tag itself');
    assert.equal(statusTag(match({ applyBy: '2026-12-24' }), t, false)?.tone, 'attention');
    assert.equal(statusTag(match({ applyBy: '2026-12-10' }), t, false)?.tone, 'urgent');
    assert.equal(statusTag(match({ applyBy: '2026-12-01' }), t, false)?.tone, 'closed');
    assert.deepEqual([statusTag(match({}), t, true)?.text, statusTag(match({}), t, true)?.tone], ['Nuovo', 'attention']);
    assert.equal(statusTag(match({}), t, false), null);
  });

  it('shows the car (else the bike) on the card only without a bus time, and the km only where they mean something', () => {
    const profile = { travel: { modes: ['car', 'bike', 'bus'] }, home: null, location: { searchWhere: 'Rho' } } as never;
    const far = match({ distanceKm: 6, distancePrecise: true, busMinutes: 30 });
    assert.deepEqual(travelOf(far, profile), { km: 6, car: 20, bike: 30, bus: true });
    // Home 1 km from the centre of its own town, the posting naming only the town: no km at all
    assert.deepEqual(travelOf(match({ distanceKm: 1, location: 'Rho' }), profile), { km: null, car: null, bike: null, bus: false });
  });

  it('names the employer, else always says «Azienda non indicata», with what the posting says about it in short', () => {
    assert.deepEqual(cardCompany({ employer: 'Bar Centrale', employerAbout: null, publisher: null }), { who: 'Bar Centrale', via: null, about: null });
    assert.deepEqual(cardCompany({ employer: null, employerAbout: 'negozio in centro', publisher: 'Atlas' }),
      { who: 'Azienda non indicata («negozio in centro»)', via: 'tramite Atlas', about: null });
    const long = 'importante azienda del settore alimentare con sede in provincia';
    assert.deepEqual(cardCompany({ employer: null, employerAbout: long, publisher: null }),
      { who: 'Azienda non indicata («importante azienda del settore alimentare con sede…»)', via: null, about: long });
    assert.deepEqual(cardCompany({ employer: null, employerAbout: null, publisher: null }), { who: 'Azienda non indicata', via: null, about: null });
  });
});

describe('«Togli i filtri» (#248)', () => {
  it('takes off what narrowed the list, and leaves the order, the minimum score and the doubtful postings as they are', () => {
    const narrowed = {
      sort: 'near', track: 'main', place: 'Borgo Prova', minScore: 0, hideFluff: false, maxKm: 15,
      mode: 'remoto', country: 'estero', lang: 'italiano',
    } as const;
    assert.deepEqual(unnarrowed(narrowed), {
      sort: 'near', track: 'all', place: 'all', minScore: 0, hideFluff: false, maxKm: 0, mode: 'all', country: 'all', lang: 'all',
    });
    assert.equal(unnarrowed({ ...narrowed, minScore: 50, hideFluff: true }).minScore, 50);
  });
});

describe('the choices of a filter in sight', () => {
  const zones = (n: number) => Array.from({ length: n }, (_, i) => [i, `Zona ${i}`] as const);
  const shown = (n: number, on: number) => firstChoices(zones(n), on).map(([v]) => v);

  it('are the first six and the one that is on, wherever it is', () => {
    assert.deepEqual(shown(40, 0), [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(shown(40, 30), [0, 1, 2, 3, 4, 5, 30]);
  });

  it('are all of them when a button would hide one alone', () => {
    assert.equal(shown(7, 0).length, 7);
    assert.equal(shown(8, 0).length, 6);
  });
});

// A posting the AI couldn't score says so in plain words; the error as it came is behind «Dettagli tecnici» (#160)
describe('a posting without a score', () => {
  it('says what happened and whether it is tried again, never the raw error', () => {
    const failed = scoreErrorText({ error: 'LLM HTTP 500: upstream', userState: 'new' });
    assert.equal(failed, "L'AI non è riuscita a valutare questo annuncio. Riprovo domani; intanto puoi aprirlo e leggerlo.");
    assert.doesNotMatch(failed, /HTTP|LLM/);
    assert.equal(scoreErrorText({ error: 'x', userState: 'applied' }), "L'AI non è riuscita a valutare questo annuncio. Puoi aprirlo e leggerlo.");
    // The AI on the internet would refuse again: no new try promised, the old Claude text too
    for (const error of [CLOUD_REFUSED, CLAUDE_REFUSED]) {
      assert.equal(scoreErrorText({ error, userState: 'new' }), "L'AI su internet non ha voluto valutare questo annuncio: puoi aprirlo e leggerlo lo stesso.");
    }
  });
});
