import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { distanceShort, distanceTip } from '../src/lib/matches.ts';
import { missingOnCard } from '../src/lib/requirements.ts';
import { workTags } from '../src/lib/workTags.ts';
import { match } from './fixtures.ts';
import { HEARD, part, render, seen } from './render.ts';

register('./tsx-loader.ts', import.meta.url);

// A posting's card in three fixed bands (#161, #248): what decides (the title, which opens the posting, one status tag,
// who and where, the pay), why (the first reason and warning), what to do (the buttons, the stars); the rest is in the
// open posting, nothing lost (JobCard.tsx, Posting.tsx, JobChips.tsx, CardDetails.tsx, ScoreRing.tsx, lib/matches.ts)

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

const card = (m: Match, open = false, p: Profile = profile) => render(m, p, { open });

const pay = (estimated: boolean): Match['pay'] => ({
  label: 'circa 24.000 € lordi l\'anno', detail: 'Stima: dai minimi del contratto nazionale', estimated,
  ral: [24169, 24169], netMonthly: [1420, 1420], netDetail: 'Netto stimato: con le detrazioni da lavoro dipendente',
});

describe('the roles the AI matched', () => {
  it('are under «Tutti i dati» only: the title says the job', async () => {
    const $ = await card(match({ title: 'Impiegato/a accoglienza', roles: ['Segretario/a', 'Addetto/a back office'] }), true);
    assert.equal($('.card-roles').length, 0);
    assert.ok(part($, 'Tutti i dati').text().includes('RuoliSegretario/a, Addetto/a back office'), part($, 'Tutti i dati').text());
  });
});

describe('the pay on a card', () => {
  it('is the take-home pay in plain words; the open posting adds the yearly gross; each marks an estimate once', async () => {
    const $ = await card(match({ pay: pay(true) }));
    assert.equal(seen($, '.fact-line'), 'circa 1.420 € netti al mese stima');
    assert.doesNotMatch($('.fact-line').html()!, /--good/, 'the green is for a pay the posting states');
    const open = await card(match({ pay: pay(true) }), true);
    assert.match(seen(open, '.key-facts'), /^Stipendiocirca 1\.420 € netti al mese24\.000 € lordi l'anno stima/);
    assert.doesNotMatch(seen(open, '.key-facts'), /RAL|~/);
    assert.equal(open('.key-facts [data-variant=secondary]').length, 1, 'one «stima»');
    const tip = open('.key-facts .tip').first().attr('aria-description') ?? '';
    assert.ok(tip.includes("Lordo: circa 24.000 € lordi l'anno (stima)."), tip);
  });

  it('writes a stated pay without «stima», a range as a range', async () => {
    const $ = await card(match({ pay: { ...pay(false)!, ral: [26782, 30000] } }), true);
    assert.match(seen($, '.key-facts'), /26\.782–30\.000 € lordi l'anno/);
    assert.equal($('.key-facts [data-variant=secondary]').length, 0);
    // A net stated by the posting has no gross to show
    const net = await card(match({ pay: { ...pay(false)!, ral: null } }), true);
    assert.doesNotMatch(seen(net, '.key-facts'), /lordi/);
  });

  it('keeps the gross figure under «Tutti i dati»', async () => {
    const $ = await card(match({ pay: pay(false) }), true);
    const grid = part($, 'Tutti i dati').text();
    assert.ok(grid.includes("circa 24.000 € lordi l'anno"), grid);
    assert.ok(grid.includes('circa 1.420 €/mese'), grid);
  });

  it('shows the gross figure alone when there is no estimate of the net', async () => {
    const $ = await card(match({ pay: { ...pay(false)!, netMonthly: null, netDetail: null } }));
    assert.equal(seen($, '.fact-line'), "circa 24.000 € lordi l'anno");
    assert.match($('.fact-line').html()!, /--good/);
  });

  it('leaves the experience asked to «Tutti i dati»', async () => {
    const facts = { pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: 2, benefits: [] };
    const closed = await card(match({ facts, contract: 'Tempo indeterminato' }));
    assert.equal(seen(closed, '.fact-line'), 'Tempo indeterminato');
    const open = await card(match({ facts, contract: 'Tempo indeterminato' }), true);
    assert.ok(part(open, 'Tutti i dati').text().includes('EsperienzaAlmeno 2 anni'));
  });
});

describe('the hours on a card', () => {
  it('are part-time under 35 a week; from 35 to 39 only when the posting says so', async () => {
    const line = async (weeklyHours: number, partTime = false) => seen(await card(match({
      partTime, facts: { pay: null, ccnl: null, level: null, contract: null, weeklyHours, workMode: null, experienceYears: null, benefits: [] },
    })), '.fact-line');
    assert.equal(await line(36), '36 h a settimana');
    assert.equal(await line(39), '39 h a settimana');
    assert.equal(await line(24), 'Part-time, 24 h a settimana', 'read by the AI only');
    assert.equal(await line(36, true), 'Part-time, 36 h a settimana');
    assert.equal(await line(40, true), '40 h a settimana', '«part time/full time» in the title');
  });
});

describe('the title of a card', () => {
  it('opens the posting, says which one is open, and leaves the way out to «Apri sul sito»', async () => {
    const $ = await card(match({}));
    const title = $('h3.card-title > button.card-title-btn');
    assert.equal(title.length, 1);
    assert.equal(title.attr('aria-current'), undefined);
    assert.equal($('.card-title a').length, 0, 'no link out of the app');
    assert.equal($('.card-footer a[aria-label="Apri sul sito"]').attr('href'), 'https://example.com/1');
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { JobCard } = await import('../src/jobs/JobCard.tsx');
    const noop = () => undefined;
    const open = load(renderToStaticMarkup(createElement(JobCard,
      { m: match({}), profile, now: Date.now(), open: true, beside: true, onChange: noop, onRated: noop, onOpen: noop })));
    assert.equal(open('.card-title-btn').attr('aria-current'), 'true');
    // Beside the open posting the same buttons are icons, each with its words
    assert.deepEqual(open('.card-footer').find('a, button:not(.star)').map((_, b) => open(b).attr('aria-label')).get(), ['Apri sul sito', 'Salva', 'Non mi interessa']);
  });
});

describe('the trust of a posting', () => {
  it('has one slot, under the score: «Affidabile» or «Sospetto», nothing for «Da verificare»', async () => {
    const high = await card(match({ trust: 90, trustNotes: ['Email aziendale.'] }));
    assert.equal(high('.score .score-trust').text(), 'Affidabile');
    assert.match(high(`h3 + ${HEARD}`).text(), /\. Affidabile: Email aziendale\.$/);
    const low = await card(match({ trust: 20, trustNotes: ['Chiede soldi.'] }));
    assert.equal(low('.score .score-trust').text(), 'Sospetto');
    assert.ok(low('.score').hasClass('suspicious'));
    const mid = await card(match({ trust: 55 }));
    assert.equal(mid('.score-trust').length, 0);
  });

  it('says «Azienda non indicata» once, on the company line, with what to ask', async () => {
    const $ = await card(match({ company: 'Atlas Lavoro', employer: null, publisher: 'Atlas Lavoro', trust: 60, anonymous: true }));
    assert.equal($('.score-trust').length, 0);
    assert.equal(seen($, '.card-facts'), 'Azienda non indicata · tramite Atlas Lavoro · Rho');
    assert.equal(seen($, '.card-body').split('Azienda non indicata').length - 1, 1);
    const open = await card(match({ company: 'Atlas Lavoro', employer: null, publisher: 'Atlas Lavoro', trust: 60, anonymous: true }), true);
    const tip = open('.card-facts .tip').first().attr('aria-description');
    assert.equal(tip, "Chiedi il nome dell'azienda prima di mandare il CV.");
  });
});

describe('the place on a card', () => {
  const placed = { distanceKm: 12.4, distancePrecise: false, workArea: 'Borgo Prova', workSource: 'area' } as const;

  it('gives the distance short, with the sentence in its tooltip and under «Tutti i dati»', async () => {
    assert.equal(distanceShort(12.4, placed), '~12 km');
    assert.equal(distanceShort(3.24, { distancePrecise: true }), '3,2 km');
    assert.match(distanceTip(12.4, placed), /^Circa 12 km in linea d'aria da casa fino al centro di Borgo Prova, .*la strada da fare è più lunga\.$/);
    const closed = await card(match(placed));
    assert.ok(seen(closed, '.card-facts').includes('Rho · ~12 km'), seen(closed, '.card-facts'));
    const $ = await card(match(placed), true);
    assert.match(seen($, '.key-facts'), /Da casa~12 km/);
    assert.doesNotMatch(seen($, '.key-facts') + seen(closed, '.card-facts'), /in linea d'aria/);
    assert.match($('.key-facts .tip').attr('aria-description') ?? '', /Circa 12 km in linea d'aria da casa/);
    assert.ok(part($, 'Tutti i dati').text().includes("Distanza da casacirca 12 km in linea d'aria fino al centro di Borgo Prova"),
      part($, 'Tutti i dati').text());
  });

  it('shows one time: by bus when it has one, the car\'s then under «Tutti i dati»', async () => {
    const byCar = { ...profile, travel: { modes: ['car', 'bus'] } } as unknown as Profile;
    for (const [open, where] of [[false, '.card-facts'], [true, '.key-facts']] as const) {
      const both = await card(match({ ...placed, busMinutes: 35 }), open, byCar);
      assert.match(seen(both, where), /35 min con i mezzi/);
      assert.doesNotMatch(seen(both, where), /in auto/, 'no car time next to the bus');
    }
    const bus = await card(match({ ...placed, busMinutes: 35 }), true, byCar);
    assert.ok(part(bus, 'Tutti i dati').text().includes('In autocirca'), part(bus, 'Tutti i dati').text());
    const car = await card(match(placed), false, byCar);
    assert.match(seen(car, '.card-facts'), /circa \d+ min/);
  });

  it('has no flag of its own: «Posizione sbagliata?» is under «Come arrivare»', async () => {
    const $ = await card(match({ ...placed, distancePrecise: true }));
    assert.equal($('.place-flag').length, 0);
    assert.doesNotMatch($.root().text(), /Posizione sbagliata/);
    assert.match((await card(match({ ...placed, distancePrecise: true }), true)).root().text(), /Posizione sbagliata\?/);
  });
});

describe('what a card leaves to the open posting', () => {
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
    assert.match(part(open, 'Tutti i dati').text().replace(/\s+/g, ' '), /Fonte: freehire · trovato .* · freehire lo mostrava ancora 2 h fa · arrivato su Telegram$/);
  });

  it('keeps on the card the link back a source asks for (Adzuna)', async () => {
    const $ = await card(match({ source: 'adzuna' }));
    assert.equal($('a.source-tag').attr('href'), 'https://www.adzuna.it');
  });
});

describe('the status tag of a card', () => {
  const underTitle = ($: Awaited<ReturnType<typeof card>>) => $('h3').parent().next().find('.status-tag');
  const now = Date.now();
  const day = (d: number) => {
    const t = new Date(now + d * 86_400_000);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  };

  it('is on its own line under the title, one at a time, in the colours of its role', async () => {
    const soon = await card(match({ applyBy: day(10) }));
    assert.equal(underTitle(soon).length, 1);
    assert.equal(underTitle(soon).attr('data-variant'), 'yellow', 'not the selected colour');
    assert.match(soon('.status-tag').text(), /^Candidati entro/);
    const last = await card(match({ applyBy: day(0) }));
    assert.ok(last('.status-tag').hasClass('is-urgent'));
    const expired = await card(match({ userState: 'expired', applyBy: day(-3) }));
    assert.equal(expired('.status-tag').attr('data-variant'), 'outline', 'not the errors\' red');
    assert.equal((await card(match({})))('.status-tag').length, 0);
  });

  it('gives «Nuovo» way to a stop tag, still said to screen readers', async () => {
    const isNew = (m: Match) => render(m, profile, { now, isNew: true });
    assert.equal((await isNew(match({})))('.status-tag').text(), 'Nuovo');
    const both = await isNew(match({ applyBy: day(10) }));
    assert.equal(both('.status-tag').length, 1);
    assert.match(both('.status-tag').text(), /^Candidati entro/);
    assert.equal(both(`.status-tag + ${HEARD}`).text(), ' · Nuovo');
  });

  it('says where an application stands, which the open posting has in full (#313)', async () => {
    const waiting = match({
      userState: 'applied', application: { at: new Date(now - 9 * 86_400_000).toISOString(), stage: 'sent', notes: '', remindedAt: null, remindAfter: null, interview: null },
    });
    const $ = await card(waiting);
    assert.equal(underTitle($).text(), 'Da sollecitare: inviata 9 giorni fa');
    assert.equal(underTitle($).attr('data-variant'), 'yellow');
    const open = await render(waiting, profile, { open: true, now });
    assert.equal(open('.status-tag').length, 0);
    assert.match(open('.posting-body').text(), /Nessuna risposta da 9 giorni/);
    // Sent late in the evening: the calendar's days in both, though the eighth time 24 hours isn't over
    const late = new Date();
    late.setDate(late.getDate() - 8);
    late.setHours(23, 59, 59);
    const box = await render({ ...waiting, application: { ...waiting.application!, at: late.toISOString() } }, profile, { open: true });
    assert.match(box('.posting-body').text(), /8 giorni fa/);
    assert.match(box('.posting-body').text(), /Nessuna risposta da 8 giorni/);
  });
});

describe('how the job is done, and a must the profile lacks', () => {
  const m = match({ workMode: 'remoto', country: 'Italia', asked: [{ id: 'patente-b', plus: false }] });
  const lacks = { ...profile, has: ['diploma'] } as unknown as Profile;
  const chips = ($: Awaited<ReturnType<typeof card>>) => $('.work-chips > li').map((_, li) => $(li).text()).get();

  it('are the same chips in the list and in the open posting, on a row apart from who hires and where (#335)', async () => {
    const list = await card(m, false, lacks);
    const open = await card(m, true, lacks);
    const texts = [...workTags(m).map((t) => t.text), missingOnCard(m.asked, lacks)!.short];
    assert.ok(texts.length >= 3, texts.join());
    for (const $ of [list, open]) {
      assert.deepEqual(chips($), texts);
      for (const t of texts) assert.ok(!seen($, '.card-facts').includes(t), t);
      assert.deepEqual($('.work-chip[data-variant=yellow]').map((_, c) => $(c).closest('li').index()).get(), [texts.length - 1]);
    }
    assert.equal(list('.work-chips .tip').length, 0);
    assert.equal(open('.work-chips .work-chip.tip').length, texts.length);
  });

  it('take no room when there is nothing to say', async () => {
    for (const open of [false, true]) assert.equal((await card(match({}), open))('.work-chips').length, 0);
  });
});

describe('the last band of a card', () => {
  it('has the stars after the buttons, named «Ti piace?»', async () => {
    const $ = await card(match({}));
    const footer = $('.card-footer');
    const stars = footer.find('.stars');
    assert.equal(stars.find('button').length, 5);
    assert.equal(stars.prev(HEARD).text(), 'Ti piace?');
    assert.equal(footer.find('a, button').index(stars.find('button').first()), 3);
  });

  it('leaves the explanations to the open posting, each opened by a button that says it', async () => {
    const m = match({
      company: 'Atlas Lavoro', employer: null, publisher: 'Atlas Lavoro', distanceKm: 8, distancePrecise: true, pay: pay(true), workMode: 'remoto',
    });
    assert.equal((await card(m))('.card-body .tip').length, 0, 'the whole card opens the posting');
    const $ = await card(m, true);
    const tips = $('.posting-head .tip').toArray();
    assert.ok(tips.length >= 3);
    for (const t of tips) assert.ok($(t).is('[role=button][tabindex=0][aria-haspopup=dialog][aria-description]'), $(t).text());
  });
});
