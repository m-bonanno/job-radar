import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, before, describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// A long list as first drawn, on a phone: 50 cards, then the button that draws more, then the postings in valutazione
// (JobsView.tsx, lib/matches.ts, firstCards)

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

const page = { location: { hash: '#annunci' }, history: { state: null as unknown } };

/** The rows of «Da vedere»: how many cards, and the last two: what they say, a card by its id */
async function rows(matches: Match[], state: unknown = null) {
  page.history.state = state;
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { JobsView } = await import('../src/jobs/JobsView.tsx');
  const noop = () => undefined;
  const $ = load(renderToStaticMarkup(createElement(JobsView, {
    profile, view: 'inbox', matches, loaded: true, listVersion: 0, onMatch: () => noop, onHold: noop, onChange: noop, onLeave: noop, now: Date.now(),
  } as never)));
  const all = $('.cards > li').toArray();
  return { cards: all.filter((li) => $(li).is('[data-job]')).length, last: all.slice(-2).map((li) => $(li).attr('data-job') ?? $(li).text()) };
}

describe('a long list', () => {
  before(() => Object.assign(globalThis, { window: page, document: { createElement: () => ({}) } }));
  after(() => ['window', 'document'].forEach((name) => Reflect.deleteProperty(globalThis, name)));

  const scored = Array.from({ length: 60 }, (_, i) => match({ jobId: `j${i}`, title: `Segretario/a ${i}`, company: `Azienda ${i}`, employer: `Azienda ${i}` }));
  const waiting = [1, 2, 3].map((i) => match({ jobId: `w${i}`, title: `Addetto/a ${i}`, status: 'pending', score: null }));

  it('stops at 50, and says how many are left before the ones in valutazione', async () => {
    assert.deepEqual(await rows([...scored, ...waiting]), { cards: 50, last: ['Mostra altri 10 (ne restano 10)', '3 annunci in valutazioneMostra'] });
    assert.deepEqual(await rows([...scored, ...waiting], { cards: 100 }), { cards: 60, last: ['j59', '3 annunci in valutazioneMostra'] });
    assert.deepEqual((await rows(scored.slice(0, 51))).last, ['j49', "Mostra l'ultimo"]);
  });
});
