import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { moreReasons } from '../src/lib/matches.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// The AI's reasons on a posting's card and in its «Dettagli» (JobCard.tsx, CardDetails.tsx, moreReasons in lib/matches.ts)

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

async function card(m: Match, open: boolean) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { JobCard } = await import('../src/jobs/JobCard.tsx');
  const html = renderToStaticMarkup(createElement(JobCard, {
    m, profile, onChange: async () => {}, now: Date.now(), startOpen: open,
  }));
  return load(html);
}

const shown = ($: ReturnType<typeof load>) => $('.card-reasons li').map((_, li) => $(li).text()).get();

describe('the reasons on a card', () => {
  it('shows every reason with the details open, however many there are', async () => {
    for (const [reasons, redFlags] of [[['Uno'], []], [['Uno', 'Due'], []], [['Uno', 'Due'], ['Attenzione']], [['Uno', 'Due', 'Tre'], []],
      [['Uno'], ['A', 'B']]] as const) {
      const m = match({ reasons: [...reasons], redFlags: [...redFlags] });
      const all = [...reasons, ...redFlags];
      const $ = await card(m, true);
      for (const r of all) assert.ok(shown($).some((t) => t.includes(r)), `«${r}» is missing with ${all.length} reasons open`);
      assert.equal(shown($).length, all.length, 'each reason once');
    }
  });

  it('shows only the first reason and the first warning while closed', async () => {
    const $ = await card(match({ reasons: ['Uno', 'Due'], redFlags: ['A', 'B'] }), false);
    assert.equal(shown($).length, 2);
    assert.ok(shown($)[0]!.includes('Uno'));
    assert.ok(shown($)[1]!.includes('A'));
  });

  it('says when there is more than the card shows', () => {
    assert.equal(moreReasons({ reasons: ['Uno'], redFlags: ['A'] }), false);
    assert.equal(moreReasons({ reasons: ['Uno', 'Due'], redFlags: [] }), true);
    assert.equal(moreReasons({ reasons: [], redFlags: ['A', 'B'] }), true);
  });
});

// The score column comes first on screen; screen readers hear it right after the title (#166)
describe('the score for screen readers', () => {
  it('follows the title, and the column itself is only for the eyes', async () => {
    const $ = await card(match({ score: 92, trust: 55 }), false);
    assert.equal($('.card-head h3 + .sr-only').text(), 'Molto adatto: punteggio 92 su 100');
    // With the trust slot under the score (#248)
    const trusted = await card(match({ score: 92, trust: 80 }), false);
    assert.equal(trusted('.card-head h3 + .sr-only').text(), 'Molto adatto: punteggio 92 su 100. Affidabile: affidabilità 80 su 100');
    assert.equal($('.score').attr('aria-hidden'), 'true');
    assert.equal($('.score[role]').length, 0);
  });

  it('says a posting is being scored', async () => {
    const $ = await card(match({ status: 'pending', score: null }), false);
    assert.equal($('.card-head h3 + .sr-only').text(), 'In valutazione');
  });
});

// The details of a card (#161): across the whole card, not only under the body, with a way to close them at the end
describe('the details of a card', () => {
  it('span the card under the score and end with «Chiudi dettagli»', async () => {
    const $ = await card(match({}), true);
    assert.equal($('li.card > .card-details').length, 1);
    assert.equal($('.card-body .card-details').length, 0);
    const last = $('.card-details').children().last();
    assert.ok(last.is('button.details-close'));
    assert.match(last.text(), /Chiudi dettagli/);
    assert.equal(last.attr('aria-controls'), $('.card-details').attr('id'));
  });

  it('are not there while closed', async () => {
    const $ = await card(match({}), false);
    assert.equal($('.card-details').length, 0);
    assert.equal($('.details-close').length, 0);
  });
});

describe('the points from the ratings on a card (#236)', () => {
  it('puts them under the score in words, and keeps only why under the reasons, without the star (#248)', async () => {
    const $ = await card(match({ score: 73, tasteShift: -3, tasteNote: 'Simile ad annunci che non ti sono piaciuti.' }), true);
    assert.equal($('.score .score-taste').text(), '−3 dai voti');
    assert.match($('.score').attr('title')!, /\(3 punti in meno dai tuoi voti\)/);
    assert.match($('.sr-only').first().text(), /punteggio 73 su 100 \(3 punti in meno dai tuoi voti\)/);
    assert.equal($('.taste-note').text().trim(), 'Dai tuoi voti: Simile ad annunci che non ti sono piaciuti');
    assert.doesNotMatch($('.score, .taste-note').text(), /★/);
  });

  it('shows nothing when the ratings moved nothing', async () => {
    const $ = await card(match({ score: 73, tasteShift: 0 }), true);
    assert.equal($('.score-taste').length, 0);
    assert.equal($('.taste-note').length, 0);
  });
});
