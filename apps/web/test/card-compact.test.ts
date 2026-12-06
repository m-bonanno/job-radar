import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { cardRoles } from '../src/lib/matches.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// A shorter posting card (#161): the roles only when the title doesn't say them, one pay figure, the stars on the
// buttons' line, «Affidabile» with the source (JobCard.tsx, JobChips.tsx, cardRoles in lib/matches.ts)

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

async function card(m: Match, open = false) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { JobCard } = await import('../src/jobs/JobCard.tsx');
  return load(renderToStaticMarkup(createElement(JobCard, { m, profile, onChange: async () => {}, now: Date.now(), startOpen: open })));
}

const pay = (estimated: boolean): Match['pay'] => ({
  label: 'circa 24.000 € lordi l\'anno', detail: 'Stima: dai minimi del contratto nazionale', estimated,
  ral: [24000, 24000], netMonthly: [1420, 1420], netDetail: 'Netto stimato: con le detrazioni da lavoro dipendente',
});

describe('the roles on a card', () => {
  it('are left out when the title already names one of them', () => {
    const roles = ['Segretario/a', 'Addetto/a back office'];
    assert.deepEqual(cardRoles('Segretario/a studio dentistico', roles), []);
    assert.deepEqual(cardRoles('Impiegato/a back office ordini', roles), []);
    assert.deepEqual(cardRoles('Segretaria di direzione', roles), [], 'another ending of the same word');
    assert.deepEqual(cardRoles('SEGRETERIA E ACCOGLIENZA', ['Segretario/a']), [], 'the field, not only the person');
    assert.deepEqual(cardRoles('Commessa part-time', ['Commesso/a']), []);
    assert.deepEqual(cardRoles('Addetta alle vendite', ['Addetto/a vendite']), []);
  });

  it('are shown when the title says something else', () => {
    const roles = ['Segretario/a', 'Addetto/a back office'];
    assert.deepEqual(cardRoles('Impiegato/a accoglienza', roles), roles);
    assert.deepEqual(cardRoles('Receptionist', ['Segretario/a']), ['Segretario/a']);
    assert.deepEqual(cardRoles('Segretario/a', []), []);
  });

  it('are muted text on the card, and listed in «Dettagli» either way', async () => {
    const named = await card(match({ title: 'Segretario/a studio dentistico', roles: ['Segretario/a'] }), true);
    assert.equal(named('.card-roles').length, 0);
    assert.ok(named('.job-facts-grid').text().includes('RuoloSegretario/a'), named('.job-facts-grid').text());

    const other = await card(match({ title: 'Impiegato/a accoglienza', roles: ['Segretario/a', 'Addetto/a back office'] }));
    assert.equal(other('.card-roles').text(), 'Ruoli: Segretario/a · Addetto/a back office');
    assert.equal(other('.role-tag').length, 0, 'no amber chips');
  });
});

describe('the pay on a card', () => {
  it('is the take-home estimate, then the RAL as Italians quote it, with the gross in the tooltips', async () => {
    const $ = await card(match({ pay: pay(true) }));
    const line = $('.fact-line');
    assert.equal(line.find('.fact.net').length, 1);
    const seen = line.clone();
    seen.find('[role=tooltip]').remove();
    assert.ok(!seen.text().includes('lordi'), `the long gross text stays in the tooltip: ${seen.text()}`);
    assert.ok(line.find('.fact.net').text().startsWith('~1.420 €/mese netti stima'), line.text());
    // The yearly gross, estimated: «~», no second «stima»
    const ral = line.find('.fact.ral').clone();
    ral.find('[role=tooltip]').remove();
    assert.equal(ral.text(), 'RAL ~24.000 €');
    assert.ok(seen.text().indexOf('netti') < seen.text().indexOf('RAL'), 'the net first');
    const tip = line.find('.fact.net [role=tooltip]').text();
    assert.ok(tip.includes("Lordo: circa 24.000 € lordi l'anno (stima)."), tip);
    assert.ok(line.find('.fact.net').hasClass('is-estimate'), 'an estimate keeps its look');
  });

  it('writes the RAL as it is when the posting states the pay, a range as a range', async () => {
    const stated = await card(match({ pay: { ...pay(false)!, ral: [26000, 30000] } }));
    const ral = stated('.fact-line .fact.ral').clone();
    ral.find('[role=tooltip]').remove();
    assert.equal(ral.text(), 'RAL 26.000–30.000 €');
    // A net stated by the posting has no gross to show
    const net = await card(match({ pay: { ...pay(false)!, ral: null } }));
    assert.equal(net('.fact-line .fact.ral').length, 0);
  });

  it('keeps the gross figure in «Dettagli»', async () => {
    const $ = await card(match({ pay: pay(false) }), true);
    const grid = $('.job-facts-grid').text();
    assert.ok(grid.includes("circa 24.000 € lordi l'anno"), grid);
    assert.ok(grid.includes('circa 1.420 €/mese'), grid);
  });

  it('shows the gross figure alone when there is no estimate of the net', async () => {
    const $ = await card(match({ pay: { ...pay(false)!, netMonthly: null, netDetail: null } }));
    assert.equal($('.fact-line .fact.pay').length, 1);
    assert.equal($('.fact-line .fact.net').length, 0);
  });
});

describe('the lines of a card', () => {
  it('have the stars among the buttons, before «Dettagli»', async () => {
    const $ = await card(match({}));
    const footer = $('.card-footer');
    assert.equal(footer.find('.rate .stars input[type=radio]').length, 5);
    assert.equal(footer.find('.rate-label').text(), 'Ti piace?', 'still said to screen readers');
    const order = footer.children().map((_, e) => $(e).attr('class')).get();
    assert.ok(order.indexOf('rate') < order.findIndex((c) => c.includes('details-toggle')), order.join(' | '));
  });

  it('show «Affidabile» or «Azienda non indicata» with the source, not on the buttons\' line', async () => {
    const high = await card(match({ trust: 90 }));
    assert.equal(high('.card-meta .trust').length, 1);
    assert.equal(high('.card-footer .trust').length, 0);
    const unnamed = await card(match({ trust: 60, anonymous: true, employer: null }));
    assert.ok(unnamed('.card-meta .trust').text().includes('Azienda non indicata'), unnamed('.card-meta').text());
  });
});
