import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { leftOver } from '../src/lib/tripCost.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// «Quanto ti resta davvero» (#267): the take-home less the trip to work, and the hours it takes, worked out here from
// what the posting and the profile hold (lib/tripCost.ts, JobChips.tsx, CardDetails.tsx, TravelSettings.tsx)

const pay = (net: number): Match['pay'] => ({
  label: 'x', detail: 'x', estimated: false, ral: [20000, 20000], netMonthly: [net, net], netDetail: 'Netto: stima',
});
const profile = (travel: Profile['travel']) => ({
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  home: { address: 'Via Roma 1, Rho', lat: 45.5, lon: 9.0 },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75 }, travel,
}) as unknown as Profile;
const away = (m: Partial<Match>) => match({ location: 'Legnano', distanceKm: 20, distancePrecise: true, pay: pay(1200), ...m });

describe('what is left after the trip (#267)', () => {
  it('takes a car\'s cost a km of road, there and back 5 days a week, and the hours', () => {
    const l = leftOver(away({}), profile({ modes: ['car'] }))!;
    // 20 km straight, 26 of road, 52 a day, about 1.127 a month at 0,20 €
    assert.equal(l.cost, 225);
    assert.equal(l.left, 970);
    assert.equal(l.hours, 29);
    assert.equal(l.short, 'circa 970 € tolto il viaggio');
    assert.equal(l.text, 'circa 970 € al mese: 1.200 € netti meno 225 € d\'auto');
    assert.match(l.detail, /a 0,20 € al km tra carburante e usura \(una cifra media: metti la tua in Profilo → Dove\)/);
    assert.equal(l.matters, true);
    // The person's own cost, and no «cifra media»
    const own = leftOver(away({}), profile({ modes: ['car'], carCents: 10 }))!;
    assert.equal(own.left, 1090);
    assert.doesNotMatch(own.detail, /cifra media/);
  });

  it('takes the monthly pass by bus, nothing on foot or by bike', () => {
    const bus = leftOver(away({ busMinutes: 40 }), profile({ modes: ['bus'], busPass: 30 }))!;
    assert.equal(bus.cost, 30);
    assert.equal(bus.left, 1170);
    assert.equal(bus.hours, 29);
    assert.equal(bus.matters, false);
    const walk = leftOver(away({ busMinutes: 20, busWalk: true }), profile({ modes: ['bus'] }))!;
    assert.equal(walk.cost, 0);
    assert.equal(walk.text, '1.200 € netti al mese: il viaggio a piedi non costa');
    assert.equal(leftOver(away({ distanceKm: 3 }), profile({ modes: ['bike'] }))?.cost, 0);
  });

  it('has nothing for remote work, without a take-home or without a trip to count', () => {
    assert.equal(leftOver(away({ workMode: 'remoto' }), profile({ modes: ['car'] })), null);
    assert.equal(leftOver(away({ pay: null }), profile({ modes: ['car'] })), null);
    assert.equal(leftOver(away({}), profile({ modes: ['bus'] })), null);
  });

  it('is on the card when it changes the picture, and in «Dettagli» with the hours', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { JobCard } = await import('../src/jobs/JobCard.tsx');
    const html = (m: Match, p: Profile) =>
      load(renderToStaticMarkup(createElement(JobCard, { m, profile: p, onChange: async () => {}, now: Date.now(), startOpen: true })));
    const $ = html(away({}), profile({ modes: ['car'] }));
    assert.match($('.fact-line .left').text(), /circa 970 € tolto il viaggio/);
    assert.match($('.job-facts').text(), /Quanto ti restacirca 970 € al mese: 1\.200 € netti meno 225 € d'auto/);
    assert.match($('.job-facts').text(), /Tempo di viaggio\s*circa 29 ore al mese/);
    // A cheap, short trip: only in «Dettagli»
    const near = html(away({ busMinutes: 15 }), profile({ modes: ['bus'], busPass: 30 }));
    assert.equal(near('.fact-line .left').length, 0);
    assert.match(near('.job-facts').text(), /Quanto ti resta/);
  });

  it('keeps the costs when the ways to get there change, and asks them only for the ways chosen', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { TravelSettings } = await import('../src/profile/TravelSettings.tsx');
    const form = (travel: Profile['travel']) => load(renderToStaticMarkup(createElement(TravelSettings, {
      travel, allowRemote: false, remoteArea: undefined, onChange: () => {}, onRemoteArea: () => {},
    })));
    const both = form({ modes: ['car', 'bus'], busPass: 30 });
    assert.equal(both('input[aria-label^="Abbonamento"]').attr('value'), '30');
    assert.equal(both('input[aria-label^="Costo dell\'auto"]').attr('placeholder'), '0,20');
    assert.equal(form({ modes: ['bike'] })('fieldset:contains("Quanto ti costa")').length, 0);
  });
});
