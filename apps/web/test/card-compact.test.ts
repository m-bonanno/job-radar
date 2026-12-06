import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { distanceShort, distanceTip } from '../src/lib/matches.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// A posting's card in three fixed bands (#161, #248): what decides (the title, which opens «Dettagli», one status tag,
// who and where, the pay), why (the first reason and warning), what to do (the buttons, the stars, «Dettagli»); the
// rest is in «Dettagli», nothing lost (JobCard.tsx, JobChips.tsx, CardDetails.tsx, ScoreRing.tsx, lib/matches.ts)

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

async function card(m: Match, open = false, p: Profile = profile) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { JobCard } = await import('../src/jobs/JobCard.tsx');
  return load(renderToStaticMarkup(createElement(JobCard, { m, profile: p, onChange: async () => {}, now: Date.now(), startOpen: open })));
}

/** What the eyes read in a part of the card, without the tooltips' text and what is only for screen readers */
function seen($: Awaited<ReturnType<typeof card>>, selector: string): string {
  const part = $(selector).clone();
  part.find('[role=tooltip], .sr-only').remove();
  return part.text();
}

const pay = (estimated: boolean): Match['pay'] => ({
  label: 'circa 24.000 € lordi l\'anno', detail: 'Stima: dai minimi del contratto nazionale', estimated,
  ral: [24000, 24000], netMonthly: [1420, 1420], netDetail: 'Netto stimato: con le detrazioni da lavoro dipendente',
});

describe('the roles the AI matched', () => {
  it('are in «Dettagli» only: the title says the job', async () => {
    const $ = await card(match({ title: 'Impiegato/a accoglienza', roles: ['Segretario/a', 'Addetto/a back office'] }), true);
    assert.equal($('.card-roles').length, 0);
    assert.ok($('.job-facts-grid').text().includes('RuoliSegretario/a, Addetto/a back office'), $('.job-facts-grid').text());
  });
});

describe('the pay on a card', () => {
  it('is the take-home pay, then the yearly gross, in plain words and marked as an estimate once', async () => {
    const $ = await card(match({ pay: pay(true) }));
    const line = seen($, '.fact-line');
    // (the dot sticks to the fact before it)
    assert.equal(line, "circa 1.420 € netti al mese · 24.000 € lordi l'anno stima");
    assert.doesNotMatch(line, /RAL|~/);
    assert.equal($('.fact-line .fact-tag').length, 1, 'one «stima»');
    const tip = $('.fact-line .fact.net [role=tooltip]').text();
    assert.ok(tip.includes("Lordo: circa 24.000 € lordi l'anno (stima)."), tip);
    assert.ok($('.fact-line .fact.net').hasClass('is-estimate'), 'an estimate keeps its look');
  });

  it('writes a stated pay without «stima», a range as a range', async () => {
    const $ = await card(match({ pay: { ...pay(false)!, ral: [26000, 30000] } }));
    assert.equal(seen($, '.fact-line .fact.ral'), "26.000–30.000 € lordi l'anno");
    assert.equal($('.fact-line .fact-tag').length, 0);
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

  it('leaves the experience asked to «Dettagli»', async () => {
    const facts = { pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: 2, benefits: [] };
    const closed = await card(match({ facts, contract: 'Tempo indeterminato' }));
    assert.equal(seen(closed, '.fact-line'), 'Tempo indeterminato');
    const open = await card(match({ facts, contract: 'Tempo indeterminato' }), true);
    assert.ok(open('.job-facts-grid').text().includes('EsperienzaAlmeno 2 anni'));
  });
});

describe('the title of a card', () => {
  it('opens «Dettagli» like the button of that name, and leaves the way out to «Apri annuncio»', async () => {
    const $ = await card(match({}));
    const title = $('h3.card-title > button.card-title-btn');
    assert.equal(title.length, 1);
    assert.equal(title.attr('aria-expanded'), 'false');
    assert.equal(title.attr('aria-controls'), $('.details-toggle').attr('aria-controls'));
    assert.equal($('.card-title a').length, 0, 'no link out of the app');
    assert.equal($('.card-actions a.btn.open').attr('href'), 'https://example.com/1');
    const open = await card(match({}), true);
    assert.equal(open('.card-title-btn').attr('aria-expanded'), 'true');
    assert.equal(open('.card-title-btn').attr('aria-controls'), open('.card-details').attr('id'));
  });
});

describe('the trust of a posting', () => {
  it('has one slot, under the score: «Affidabile» or «Sospetto», nothing for «Da verificare»', async () => {
    const high = await card(match({ trust: 90, trustNotes: ['Email aziendale.'] }));
    assert.equal(high('.score .score-trust.high').text(), 'Affidabile');
    assert.match(high('.card-head .sr-only').text(), /\. Affidabile: Email aziendale\.$/);
    assert.equal(high('.card-body .trust, .card-meta .tip').length, 0, 'not by the source any more');
    const low = await card(match({ trust: 20, trustNotes: ['Chiede soldi.'] }));
    assert.equal(low('.score .score-trust.low').text(), 'Sospetto');
    assert.ok(low('.score').hasClass('suspicious'));
    const mid = await card(match({ trust: 55 }));
    assert.equal(mid('.score-trust').length, 0);
  });

  it('says «Azienda non indicata» once, on the company line, with what to ask', async () => {
    const $ = await card(match({ company: 'Atlas Lavoro', employer: null, publisher: 'Atlas Lavoro', trust: 60, anonymous: true }));
    assert.equal($('.score-trust').length, 0);
    assert.equal(seen($, '.card-facts > span:first-child'), 'Azienda non indicata · tramite Atlas Lavoro');
    assert.equal(seen($, '.card-body').split('Azienda non indicata').length - 1, 1);
    const tip = $('.card-facts > span:first-child .tip').first().find('[role=tooltip]').text();
    assert.equal(tip, "Chiedi il nome dell'azienda prima di mandare il CV.");
  });
});

describe('the place on a card', () => {
  const placed = { distanceKm: 12.4, distancePrecise: false, workArea: 'Borgo Prova', workSource: 'area' } as const;

  it('gives the distance short, with the sentence in its tooltip and in «Dettagli»', async () => {
    assert.equal(distanceShort(12.4, placed), '~12 km');
    assert.equal(distanceShort(3.24, { distancePrecise: true }), '3,2 km');
    assert.match(distanceTip(12.4, placed), /^Circa 12 km in linea d'aria da casa fino al centro di Borgo Prova, .*la strada da fare è più lunga\.$/);
    const $ = await card(match(placed), true);
    assert.ok(seen($, '.card-facts').includes('Rho · ~12 km'), seen($, '.card-facts'));
    assert.doesNotMatch(seen($, '.card-facts'), /in linea d'aria/);
    assert.ok($('.job-facts-grid').text().includes("Distanza da casacirca 12 km in linea d'aria fino al centro di Borgo Prova"),
      $('.job-facts-grid').text());
  });

  it('shows one time: by bus when it has one, the car\'s then in «Dettagli»', async () => {
    const byCar = { ...profile, travel: { modes: ['car', 'bus'] } } as unknown as Profile;
    const bus = await card(match({ ...placed, busMinutes: 35 }), true, byCar);
    assert.match(seen(bus, '.card-facts'), /35 min/);
    assert.doesNotMatch(seen(bus, '.card-facts'), /circa \d+ min$/, 'no car time next to the bus');
    assert.ok(bus('.job-facts-grid').text().includes('In autocirca'), bus('.job-facts-grid').text());
    const car = await card(match(placed), false, byCar);
    assert.match(seen(car, '.card-facts'), /circa \d+ min/);
  });

  it('has no flag of its own: «Posizione sbagliata?» is in «Dettagli»', async () => {
    const $ = await card(match({ ...placed, distancePrecise: true }));
    assert.equal($('.place-flag').length, 0);
  });
});

describe('what a card leaves to «Dettagli»', () => {
  const now = Date.now();
  const m = match({
    source: 'freehire', notifiedAt: new Date(now).toISOString(),
    openCheck: { source: 'freehire', listedAt: new Date(now - 2 * 3_600_000).toISOString(), missingSince: null },
  });

  it('is the source, when it was last seen there and Telegram, all on one line', async () => {
    const closed = await card(m);
    assert.equal(closed('.source-tag').length, 0);
    assert.doesNotMatch(closed('.card-body').text(), /controllato|freehire|Telegram/);
    const open = await card(m, true);
    // (the Telegram icon between two spaces)
    assert.match(open('.detail-source').text().replace(/\s+/g, ' '), /^Fonte: freehire · trovato .* · freehire lo mostrava ancora 2 h fa · arrivato su Telegram$/);
  });

  it('keeps on the card the link back a source asks for (Adzuna)', async () => {
    const $ = await card(match({ source: 'adzuna' }));
    assert.equal($('.card-meta a.source-tag').attr('href'), 'https://www.adzuna.it');
  });
});

describe('the status tag of a card', () => {
  const now = Date.now();
  const day = (d: number) => {
    const t = new Date(now + d * 86_400_000);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  };

  it('is on its own line under the title, one at a time, in the colours of its role', async () => {
    const soon = await card(match({ applyBy: day(10) }));
    assert.equal(soon('.card-head + .card-status .status-tag').length, 1);
    assert.ok(soon('.status-tag').hasClass('is-attention'), 'amber, not the selected petrol');
    assert.match(soon('.status-tag').text(), /^Candidati entro/);
    const last = await card(match({ applyBy: day(0) }));
    assert.ok(last('.status-tag').hasClass('is-urgent'));
    const expired = await card(match({ userState: 'expired', applyBy: day(-3) }));
    assert.ok(expired('.status-tag').hasClass('is-closed'), 'a neutral outline, not the errors\' red');
    assert.equal((await card(match({}))).root().find('.card-status').length, 0);
  });

  it('gives «Nuovo» way to a stop tag, still said to screen readers', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { JobCard } = await import('../src/jobs/JobCard.tsx');
    const render = (m: Match) => load(renderToStaticMarkup(createElement(JobCard, { m, profile, onChange: async () => {}, now, isNew: true })));
    assert.equal(render(match({}))('.status-tag').text(), 'Nuovo');
    const both = render(match({ applyBy: day(10) }));
    assert.equal(both('.status-tag').length, 1);
    assert.match(both('.status-tag').text(), /^Candidati entro/);
    assert.equal(both('.card-status .sr-only').text(), ' · Nuovo');
  });
});

describe('the last band of a card', () => {
  it('has the stars among the buttons, named «Ti piace?», before «Dettagli»', async () => {
    const $ = await card(match({}));
    const footer = $('.card-footer');
    assert.equal(footer.find('.rate .stars input[type=radio]').length, 5);
    assert.equal(footer.find('.rate-label').text(), 'Ti piace?');
    const order = footer.children().map((_, e) => $(e).attr('class')).get();
    assert.ok(order.indexOf('rate') < order.findIndex((c) => c.includes('details-toggle')), order.join(' | '));
  });

  it('marks every tooltip of the card with the dotted underline, or as a tag', async () => {
    const $ = await card(match({
      company: 'Atlas Lavoro', employer: null, publisher: 'Atlas Lavoro', distanceKm: 8, distancePrecise: true, pay: pay(true), workMode: 'remoto',
    }));
    const tips = $('.card-body .tip').toArray();
    assert.ok(tips.length >= 3);
    for (const t of tips) assert.ok($(t).hasClass('underlined') || $(t).hasClass('work-tag'), $(t).text());
  });
});
