import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { filterMatches, hiddenOf, noAiText, sortFor, summarize } from '../src/lib/matches.ts';
import { filters, match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// «Da vedere» for a profile with no AI at all (#225): nothing installed on this computer and no AI on the internet
// chosen. Its postings are listed without a score instead of waiting, folded, for one that won't come.

const t = Date.parse('2026-12-06T10:00:00Z');
const at = (hours: number) => new Date(t - hours * 3_600_000).toISOString();
const ids = (list: Match[]) => list.map((m) => m.jobId);
const unscored = (m: Partial<Match>) => match({ status: 'pending', score: null, trust: null, ...m });

describe('«Da vedere» without an AI', () => {
  const list = [
    unscored({ jobId: 'older', firstSeenAt: at(30), postedAt: at(40) }),
    unscored({ jobId: 'newest', firstSeenAt: at(1) }),
    unscored({ jobId: 'near', firstSeenAt: at(10), distanceKm: 2 }),
    unscored({ jobId: 'far', firstSeenAt: at(3), distanceKm: 25 }),
  ];

  it('lists the postings not scored yet like scored ones, none folded, and counts them', () => {
    const r = filterMatches(list, filters({ noAi: true, sort: 'recent', now: t }));
    assert.deepEqual(ids(r.list), ['newest', 'far', 'near', 'older']);
    assert.deepEqual(r.pending, []);
    assert.equal(hiddenOf(r), 0);
    // With an AI, even one that is down or busy, they wait folded as before
    const folded = filterMatches(list, filters({ sort: 'recent', now: t }));
    assert.deepEqual(folded.list, []);
    assert.equal(folded.pending.length, 4);
  });

  it('marks the ones found since the last visit as new, first', () => {
    const r = filterMatches(list, filters({ noAi: true, sort: 'near', since: at(5), now: t }));
    assert.deepEqual(ids(r.list), ['far', 'newest', 'near', 'older']);
    assert.equal(r.fresh, 2);
  });

  it('starts with the nearest first when the profile has a home, else the newest; another order chosen stays', () => {
    assert.equal(sortFor('score', true, true), 'near');
    assert.equal(sortFor('score', true, false), 'recent');
    assert.equal(sortFor('pay', true, true), 'pay');
    assert.equal(sortFor('recent', true, true), 'recent');
    // With an AI, the score as before
    assert.equal(sortFor('score', false, true), 'score');
    const near = filterMatches(list, filters({ noAi: true, sort: sortFor('score', true, true), now: t }));
    // Without a distance (remote, or the place isn't known): last, the newest first
    assert.deepEqual(ids(near.list), ['near', 'far', 'newest', 'older']);
  });

  it('still hides the old scores under the filter, from a time the profile had an AI', () => {
    const r = filterMatches([...list, match({ jobId: 'low', score: 30 }), match({ jobId: 'good', score: 80 })],
      filters({ noAi: true, sort: 'recent', now: t }));
    assert.equal(r.hiddenByScore, 1);
    assert.ok(ids(r.list).includes('good'));
  });

  it('counts the new ones of the last day, and none as «molto adatto»', () => {
    // Not even one with a high score, from a time the profile had an AI
    assert.deepEqual(summarize([...list, match({ jobId: 'good', score: 90, firstSeenAt: at(30) })], 50, true, t, true), { great: 0, today: 3, sent: 0 });
    assert.equal(summarize(list, 50, true, t).today, 0, 'with an AI they are counted once scored');
  });

  it('says plainly that there is no score, and in what order the postings are', () => {
    assert.match(noAiText('recent'), /^Senza un'AI gli annunci non hanno un punteggio: .*, dal più recente\.$/);
    assert.match(noAiText('near'), /dal più vicino a casa\.$/);
    assert.match(noAiText('pay'), /regole del profilo\.$/);
  });
});

describe('a card without an AI', () => {
  const profile = {
    id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
    location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
    hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
    notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
  } as unknown as Profile;

  async function card(m: Match, noAi: boolean) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { JobCard } = await import('../src/jobs/JobCard.tsx');
    return load(renderToStaticMarkup(createElement(JobCard, { m, profile, onChange: async () => {}, now: t, noAi })));
  }

  it('says it has no score, never that the AI is about to evaluate it', async () => {
    const $ = await card(unscored({ jobId: 'x', firstSeenAt: at(1) }), true);
    assert.equal($('.score').hasClass('working'), false);
    assert.equal($('.score-of').text(), 'senza AI');
    assert.equal($('.sr-only').first().text(), 'Senza punteggio');
    assert.doesNotMatch($.text(), /in valutazione|in attesa/i);
  });

  it('with an AI, still says the score is on its way', async () => {
    const $ = await card(unscored({ jobId: 'x', firstSeenAt: at(1) }), false);
    assert.equal($('.score').hasClass('working'), true);
    assert.match($('.card-note').text(), /^In valutazione: l'AI sta per leggerlo\.$/);
    assert.equal($('.score-of').text(), 'in valutazione');
    const { scoreSpoken } = await import('../src/components/ScoreRing.tsx');
    assert.equal(scoreSpoken(unscored({}), t), 'In valutazione');
  });
});
