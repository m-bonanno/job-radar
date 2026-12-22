import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, PlaceNumbers, PlaceReport } from '../../../shared/types.ts';
import {
  anyWrong, cell, HOME_POINT_HINT, NUMBER_ROWS, numbersText, reportSent, townSourcesText, usedLine, usedMapUrl, wrongChoices, wrongLine,
} from '../src/lib/placeReport.ts';
import { match } from './fixtures.ts';

// «Posizione sbagliata?» on a job and Stato's «Distanze e posizioni» (lib/placeReport.ts, jobs/PlaceReport.tsx).
// Invented places only.
register('./tsx-loader.ts', import.meta.url);

const report = (r: Partial<PlaceReport> = {}, used: Partial<PlaceReport['used']> = {}): PlaceReport => ({
  id: 1, profileId: 'p', profileName: 'Alex Prova', createdAt: '2026-12-03T10:00:00.000Z',
  wrong: { place: true, km: true, bus: false }, rightAddress: null, note: null,
  title: 'Commesso/a', company: 'Alfa', location: 'Borgo Prova', closedAt: null,
  used: {
    source: 'branch', address: 'Alfa, Via Alta 3', lat: 45.534, lon: 9.04, approximate: false, lookupVersion: 4,
    distanceKm: 0.4, distancePrecise: true, busMinutes: 8, busWalk: true, homePoint: 'street', ...used,
  },
  ...r,
});

const numbers = (n: Partial<PlaceNumbers> = {}): PlaceNumbers => ({
  profileId: 'p', name: 'Alex Prova', home: 'street', total: 50, remote: 3, noDistance: 5, approximate: 20,
  bySource: { manual: 1, company: 10, posting: 9, site: 0, branch: 10, place: 8, town: 12 },
  townWhy: { noEmployer: 6, forClient: 2, notChecked: 1, notOnMap: 3, other: 0, textUnread: 2, sources: { freehire: 4, jooble: 8 } },
  bus: { expected: 40, missing: 4, slowerThanWalking: 2, overAnHour: 1 }, ...n,
});

describe('the report form', () => {
  it('asks about the bus only where the card shows a bus time', () => {
    assert.deepEqual(wrongChoices({ busMinutes: 12 }, true), ['place', 'km', 'bus']);
    assert.deepEqual(wrongChoices({ busMinutes: null }, true), ['place', 'km']);
    assert.deepEqual(wrongChoices({ busMinutes: 12 }, false), ['place', 'km']);
  });

  it('needs at least one thing that is wrong', () => {
    assert.equal(anyWrong({ place: false, km: false, bus: false }), false);
    assert.equal(anyWrong({ place: false, km: false, bus: true }), true);
  });

  it('says whether the right address became the workplace', () => {
    assert.match(reportSent(false), /segnalazione salvata/);
    assert.match(reportSent(true), /la sede è l'indirizzo che hai scritto/);
    assert.match(reportSent(true, 'Indirizzo non trovato'), /^Segnalazione salvata, ma .*Indirizzo non trovato$/);
  });

  async function render(m: Match, startOpen: boolean, busShown = true) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/jobs/PlaceReport.tsx', import.meta.url).href;
    type Form = (p: { m: Match; busShown: boolean; startOpen?: boolean; onChange: (m: Match) => void }) => null;
    const { PlaceReport: Form } = await import(path) as { PlaceReport: Form };
    return load(renderToStaticMarkup(createElement(Form, { m, busShown, startOpen, onChange: () => undefined })));
  }

  it('is a link until opened, then named checkboxes, the address and a note, «Segnala» off until something is ticked', async () => {
    const closed = await render(match({ busMinutes: 14 }), false);
    assert.equal(closed('button.link').text(), 'Posizione sbagliata?');
    assert.equal(closed('form').length, 0);
    const $ = await render(match({ busMinutes: 14 }), true);
    assert.equal($('legend').text(), 'Cosa non torna?');
    assert.deepEqual($('fieldset label').map((_, l) => $(l).text()).get(), ['Il posto di lavoro', 'I km da casa', 'Il tempo per arrivarci']);
    assert.equal($('input[type=text]').attr('maxlength'), '200');
    assert.equal($('textarea').attr('maxlength'), '500');
    assert.ok($('button[type=submit]').is('[disabled], [aria-disabled=true]'));
    // Who sees it, and that an address typed is looked up on the map
    assert.match($('.hint').text(), /la vede chi gestisce Job Radar.*si cerca su OpenStreetMap/);
  });
});

describe("Stato's reports", () => {
  it('say what the app used: the workplace, the km, the minutes, the home and the lookup', () => {
    assert.equal(usedLine(report()),
      "il punto vendita più vicino alla zona (Alfa, Via Alta 3) · 0,4 km in linea d'aria · 8 min a piedi · casa trovata solo come via · ricerca sulla mappa v4");
    assert.equal(usedLine(report({}, { source: 'town', address: 'Borgo Prova', approximate: true, distanceKm: 6.7, distancePrecise: false, busMinutes: null, homePoint: null, lookupVersion: null })),
      "solo il paese (Borgo Prova) · circa 6,7 km in linea d'aria");
    assert.equal(usedLine(report({}, { source: 'posting', address: 'Via Bassa', approximate: true, busWalk: false, busMinutes: 25 })).split(' · ').slice(0, 3).join(' · '),
      "l'indirizzo scritto nell'annuncio (Via Bassa), senza numero civico · 0,4 km in linea d'aria · 25 min in autobus");
    assert.match(usedLine(report({}, { source: null, address: null, distanceKm: null, busMinutes: null })), /^nessuna sede/);
  });

  it('say what is wrong in one line', () => {
    assert.equal(wrongLine({ place: true, km: true, bus: false }), 'Il posto di lavoro, i km da casa');
    assert.equal(wrongLine({ place: false, km: false, bus: true }), 'Il tempo per arrivarci');
  });

  it('link the workplace point used, never anything without one', () => {
    assert.equal(usedMapUrl(report()), 'https://www.openstreetmap.org/?mlat=45.53400&mlon=9.04000#map=18/45.53400/9.04000');
    assert.equal(usedMapUrl(report({}, { lat: null, lon: null })), null);
  });
});

describe("Stato's numbers", () => {
  it('show a share of the postings counted, and a dash where a number does not apply', () => {
    assert.equal(cell(5, 50), '5 (10%)');
    assert.equal(cell(10), '10');
    assert.equal(cell(0, 0), '0');
    assert.equal(cell(null, 40), '—');
    const missing = NUMBER_ROWS.find((r) => r.label === 'Tempo mancante')!;
    assert.equal(cell(missing.value(numbers({ bus: null })), missing.of?.(numbers({ bus: null }))), '—');
  });

  it('are copied for GitHub as numbers only: the profiles by order, never a name or a place', () => {
    const text = numbersText([numbers(), numbers({ name: 'Bea Prova', home: 'pinned', bus: null })]);
    assert.ok(!/Alex|Bea|Prova/.test(text), text);
    assert.match(text, /Profile 1 \(home point: street\): 50 postings, 3 remote left out/);
    assert.match(text, /- no km on the card: 5 \(10%\)/);
    assert.match(text, /- workplace: manual 1, company 10, posting address 9, company website 0, branch 10, named place 8, town only 12/);
    assert.match(text, /- bus: 40 expected, 4 missing \(10%\), 2 slower than walking \(5%\), 1 over an hour/);
    assert.match(text, /Profile 2 \(home point: pinned\)[\s\S]*- bus: not used/);
    assert.ok(text.includes('- town only, why: no employer or an agency 6, for an unnamed client 2, employer not looked up yet 1, not on the map 3, '
      + 'found but far 0; text not read for an address yet 2; by source: jooble 8, freehire 4'), text);
  });

  it('split «solo il paese» into its causes, as a share of it, and say its job sources by name (#110)', () => {
    const subs = NUMBER_ROWS.filter((r) => r.sub);
    assert.equal(NUMBER_ROWS[NUMBER_ROWS.indexOf(subs[0]!) - 1]!.label, 'Solo il paese');
    assert.deepEqual(subs.map((r) => cell(r.value(numbers()), r.of?.(numbers()))), ['6 (50%)', '2 (17%)', '1 (8%)', '3 (25%)', '0 (0%)', '2 (17%)']);
    assert.equal(townSourcesText({ freehire: 4, jooble: 8, adzuna: 0 }), 'Jooble 8, freehire 4');
    assert.equal(townSourcesText({}), '');
  });

  it("tell what to do about a home whose precision isn't known", () => {
    assert.match(HOME_POINT_HINT.unknown, /Correggi il punto di casa/);
    assert.equal(HOME_POINT_HINT.house, '');
  });
});
