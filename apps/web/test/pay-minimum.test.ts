import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { payView } from '../../../shared/pay.ts';
import type { JobFacts } from '../../../shared/types.ts';
import type { Match, Profile } from '../src/api.ts';
import { filterMatches } from '../src/lib/matches.ts';
import { filters, match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// Pay below the national agreement's minimum, and below the profile's own «Netto minimo» (#266): a red tag or an amber
// one on the card's pay, why written out in «Dettagli», and the second order in «Più adatti prima» (JobChips.tsx,
// lib/matches.ts, shared/pay.ts)

const facts = (f: Partial<JobFacts>): JobFacts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});
/** A posting whose pay is the posting's own words, with the view the server works out of them */
function posting(jobId: string, salary: string, f: Partial<JobFacts> = {}, score = 80): Match {
  const m = match({ jobId, salary, facts: facts(f), score, status: 'scored' });
  return { ...m, pay: payView({ ...m, facts: m.facts }) };
}

const profile = (minNetMonthly?: number) => ({
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Negozi', priority: 1, queries: ['commessa'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true }, ...(minNetMonthly && { minNetMonthly }),
}) as unknown as Profile;

async function card(m: Match, p: Profile) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { JobCard } = await import('../src/jobs/JobCard.tsx');
  return load(renderToStaticMarkup(createElement(JobCard, { m, profile: p, onChange: async () => {}, now: Date.now(), startOpen: true })));
}

describe('pay below the minimum (#266)', () => {
  it('marks pay under the CCNL minimum in red on the card, and writes out why in «Dettagli»', async () => {
    const $ = await card(posting('low', '900 € lordi al mese', { ccnl: 'CCNL Commercio', level: '4' }), profile());
    const tag = $('.fact-line .fact-tag.is-bad');
    assert.equal(tag.length, 1);
    assert.equal(tag.text(), 'sotto il minimo');
    assert.equal($('.fact-line .pay.is-low').length > 0, true);
    assert.match($('.job-facts-note.is-bad').text(), /^Paga sotto il minimo del contratto: l'annuncio offre 900 € lordi al mese/);
    assert.match($('.job-facts-note.is-bad').text(), /Il CCNL è il contratto nazionale/);
  });

  it('says nothing on pay at or above the minimum, nor on an estimate', async () => {
    const fair = await card(posting('ok', '1.900 € lordi al mese', { ccnl: 'CCNL Commercio', level: '4' }), profile());
    assert.equal(fair('.fact-tag.is-bad, .fact-tag.is-attention').length, 0);
    const estimate = match({ jobId: 'e', roles: ['Commesso/a'], status: 'scored' });
    const $ = await card({ ...estimate, pay: payView({ ...estimate, facts: null }) }, profile(1500));
    assert.equal($('.fact-tag.is-bad, .fact-tag.is-attention').length, 0);
  });

  it('marks pay under the profile\'s «Netto minimo» in amber, with the two figures', async () => {
    const $ = await card(posting('under', '1.100 € netti al mese'), profile(1300));
    assert.equal($('.fact-line .fact-tag.is-attention').text(), 'sotto il tuo minimo');
    assert.match($('.job-facts-note.is-attention').text(), /netto minimo di 1\.300 € al mese: questo annuncio arriva al massimo a circa 1\.100 € netti/);
    // Without a minimum in the profile: nothing
    assert.equal((await card(posting('under', '1.100 € netti al mese'), profile()))('.fact-tag.is-attention').length, 0);
  });

  it('puts the postings under the «Netto minimo» after the others in «Più adatti prima» only', () => {
    const list = [
      posting('under', '1.000 € netti al mese', {}, 95),
      posting('fair', '1.600 € netti al mese', {}, 70),
      match({ jobId: 'nopay', score: 80, status: 'scored' }),
    ];
    const ids = (sort: 'score' | 'recent', minNet?: number) =>
      filterMatches(list, filters({ sort, minNet, minScore: 0 })).list.map((m) => m.jobId);
    assert.deepEqual(ids('score'), ['under', 'nopay', 'fair']);
    assert.deepEqual(ids('score', 1300), ['nopay', 'fair', 'under']);
    assert.equal(ids('recent', 1300).length, 3);
  });
});
