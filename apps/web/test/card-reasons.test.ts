import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import type { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { match } from './fixtures.ts';
import { render } from './render.ts';

register('./tsx-loader.ts', import.meta.url);

// The AI's reasons on a posting's card and in the open posting (JobCard.tsx, Posting.tsx)

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

const card = (m: Match, open: boolean) => render(m, profile, { open });

const shown = ($: ReturnType<typeof load>) => $('.card-reasons li').map((_, li) => $(li).text()).get();

describe('the reasons on a card', () => {
  it('shows every reason in the open posting, however many there are', async () => {
    for (const [reasons, redFlags] of [[['Uno'], []], [['Uno', 'Due'], []], [['Uno', 'Due'], ['Attenzione']], [['Uno', 'Due', 'Tre'], []],
      [['Uno'], ['A', 'B']]] as const) {
      const m = match({ reasons: [...reasons], redFlags: [...redFlags] });
      const all = [...reasons, ...redFlags];
      const $ = await card(m, true);
      for (const r of all) assert.ok(shown($).some((t) => t.includes(r)), `«${r}» is missing with ${all.length} reasons open`);
      assert.equal(shown($).length, all.length, 'each reason once');
    }
  });

  it('shows only the first reason and the first warning in the list', async () => {
    const $ = await card(match({ reasons: ['Uno', 'Due'], redFlags: ['A', 'B'] }), false);
    assert.equal(shown($).length, 2);
    assert.ok(shown($)[0]!.includes('Uno'));
    assert.ok(shown($)[1]!.includes('A'));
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

// A theme draws its own sign on the score, or lifts it out of the card: one element with everything it says, first and
// directly in the card and in the open posting, with its level as a class and the number as a CSS variable
describe('the score, for the themes', () => {
  it('comes first in the card and in the open posting, whole', async () => {
    for (const [open, box] of [[false, 'li.card'], [true, 'article.card']] as const) {
      const $ = await card(match({ score: 92, trust: 80 }), open);
      const first = $(`${box} > :first-child`);
      assert.ok(first.is('.score.high'), String(first.attr('class')));
      assert.match(first.attr('style') ?? '', /--score:\s?92/);
      assert.match(first.text(), /92.*Molto adatto.*Affidabile/s);
      assert.equal($('.score').length, 1);
    }
    for (const [m, level] of [[{ score: 72 }, 'mid'], [{ score: 30 }, 'low'], [{ score: 80, trust: 10 }, 'suspicious']] as const) {
      assert.ok((await card(match(m), true))('.score').hasClass(level), level);
    }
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
