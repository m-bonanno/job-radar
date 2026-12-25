import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { isListing, offerState, parseListing, parseOffer, provincesFor } from '../src/sources/cliclavoro-map.ts';
import { cliclavoro, cliclavoroOfferState, UnexpectedPageError } from '../src/sources/cliclavoro.ts';
import { sourceHealth } from '../src/health.ts';
import { createProfile } from '../src/profiles.ts';
import { cliclavoroEnabled, updateSettings } from '../src/settings.ts';
import { isExcerptText } from '../../../shared/rules.ts';
import { attributionOf } from '../../../shared/sources.ts';
import type { Profile } from '../src/types.ts';

// ClicLavoro Veneto (#117): its pages in the shape they had in December 2026, with invented offers and places. A
// scratch database (test/setup.ts); no request leaves.
const page = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('a ClicLavoro Veneto search page', () => {
  const { jobs, shown } = parseListing(page('cliclavoro-listing.html'));

  it('gives each offer with its title, town and day, and a link to its page', () => {
    assert.equal(shown, 3);
    assert.deepEqual(jobs, [
      {
        source: 'cliclavoro', sourceId: '900101', title: 'Addetti alla segreteria e agli affari generali',
        location: 'Borgo di Prova (TV)', url: 'https://cpi-lavoratore.cliclavoroveneto.it/cpi/ricercaOfferte/show/900101',
        postedAt: '2026-12-04',
      },
      {
        source: 'cliclavoro', sourceId: '900102', title: 'Manovali e personale non qualificato dell’edilizia civile',
        location: 'Santa Maria del Test', url: 'https://cpi-lavoratore.cliclavoroveneto.it/cpi/ricercaOfferte/show/900102',
        postedAt: '2026-12-03',
      },
    ]);
  });

  it('is told apart from an error page', () => {
    assert.equal(isListing(page('cliclavoro-listing.html')), true);
    assert.equal(isListing('<h1>500</h1><p>Errore interno</p>'), false);
    assert.deepEqual(parseListing('<p>Risultati trovati: 0</p>'), { jobs: [], shown: 0 });
  });
});

describe('an offer\'s page', () => {
  it('gives the description, then the fields the listing hasn\'t', () => {
    assert.equal(parseOffer(page('cliclavoro-offer.html')), [
      'Per uno studio professionale di Borgo di Prova si cerca nr. 1 SEGRETARIO/A.',
      'La risorsa si occuperà di accoglienza, centralino e agenda.',
      'Richiesta patente B e conoscenza del pacchetto Office.',
      '',
      'Tipo di rapporto di lavoro offerto: Lavoro a tempo determinato',
      'CCNL: STUDI PROFESSIONALI',
      'RAL: 22.000 €',
      'Intermediata da: Ambito Provinciale - Centro per l\'Impiego di Prova',
    ].join('\n'));
  });

  it('keeps those fields when a long description is cut', () => {
    const text = parseOffer(page('cliclavoro-offer.html').replace('La risorsa', 'x'.repeat(30_000)));
    assert.equal(text?.length, 20_000);
    assert.match(text!, /x…\n\nTipo di rapporto di lavoro offerto: Lavoro a tempo determinato\nCCNL: /);
  });

  it('says whether the offer is still open: the site keeps closed ones, with a notice', () => {
    const open = page('cliclavoro-offer.html');
    assert.equal(offerState(open), 'open');
    const closed = open.replace('<div class="row border-bottom">',
      '<div class="alert alert-warning" role="alert">\n<p>Richiesta chiusa o scaduta</p>\n</div>\n<div class="row border-bottom">');
    assert.equal(offerState(closed), 'closed');
    // A page in another shape concludes nothing
    assert.equal(offerState('<h1>500</h1><p>Errore interno</p>'), undefined);
  });

  it('gives nothing for a page without an offer', () => {
    assert.equal(parseOffer('<p>Offerta non trovata</p>'), undefined);
  });

  it('is the whole offer, however short', () => {
    assert.equal(isExcerptText('cliclavoro', 120), false);
  });

  it('carries the attribution the portal\'s legal notes ask for', () => {
    assert.deepEqual(attributionOf('cliclavoro'), {
      text: 'Fonte: Regione del Veneto, www.cliclavoroveneto.it', url: 'https://www.cliclavoroveneto.it',
    });
  });
});

describe('a page built to keep the server busy', () => {
  it('is refused, nested without end', () => {
    for (const read of [parseListing, offerState, parseOffer]) {
      assert.throws(() => read('<div class="risultato">'.repeat(20_000)), /too long to search/);
    }
  });

  it('refused, concludes nothing about its offer, like a page in another shape: the others are still read', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('<div>'.repeat(20_000)));
    await assert.rejects(cliclavoroOfferState('900101'), UnexpectedPageError);
  });

  it('is read at once, with thousands of offers deep inside', () => {
    const offers = '<i class="dettaglio"><span></span></i>'.repeat(5000);
    const start = performance.now();
    assert.equal(offerState(`${'<div>'.repeat(1900)}${offers}<i class="dettaglio"><b class="row border-bottom"></b></i>`), 'open');
    // Under 0.1 s; searched from each of them (GHSA-42h4-gpjh-8xhf) it takes 20
    assert.ok(performance.now() - start < 2000);
  });
});

describe('which provinces a profile searches', () => {
  const profile = (where: string, radiusKm: number, home?: { lat: number; lon: number }, allowedPlaces: string[] = []) =>
    ({ home: home && { address: 'Via di Prova 1', ...home }, location: { searchWhere: where, radiusKm, allowedPlaces } }) as unknown as Profile;

  it('those with a town within the radius of home', () => {
    assert.deepEqual(provincesFor(profile('Verona', 10, { lat: 45.44, lon: 10.99 })), [28]);
    // Where four provinces meet, the four
    assert.deepEqual(provincesFor(profile('Castelfranco Veneto', 15, { lat: 45.67, lon: 11.93 })), [24, 26, 27, 29]);
    // Far from Veneto: none, so nothing is asked
    assert.deepEqual(provincesFor(profile('Milano', 30, { lat: 45.46, lon: 9.19 })), []);
  });

  it('without the home\'s coordinates, those its places name', () => {
    assert.deepEqual(provincesFor(profile('Treviso', 20)), [26]);
    assert.deepEqual(provincesFor(profile('Altrove', 20, undefined, ['Bassano del Grappa'])), [29]);
    assert.deepEqual(provincesFor(profile('Milano', 20)), []);
  });
});

describe('the switch in Impostazioni', () => {
  it('is off until turned on', () => {
    assert.equal(cliclavoroEnabled(), false);
    assert.equal(updateSettings({ cliclavoroEnabled: true }), undefined);
    assert.equal(cliclavoroEnabled(), true);
    assert.equal(updateSettings({ cliclavoroEnabled: false }), undefined);
    assert.equal(cliclavoroEnabled(), false);
  });

  it('on with no profile near, says why nothing is searched instead of «Spenta» (#311)', () => {
    const health = () => sourceHealth(cliclavoro, undefined, { running: false, nextRunAt: null });
    assert.equal(health().label, 'Spenta');
    updateSettings({ cliclavoroEnabled: true });
    assert.deepEqual(health(), { state: 'unused', label: 'Accesa, ma nessun profilo abita in Veneto o vicino', note: null });
    createProfile({ name: 'Alex Prova', town: 'Treviso', queries: ['magazziniere'] });
    assert.equal(health().state, 'ok');
  });
});
