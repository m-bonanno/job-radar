import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import type { Match, Profile } from '../src/api.ts';
import { match } from './fixtures.ts';
import { part, render } from './render.ts';

register('./tsx-loader.ts', import.meta.url);

// «Azienda» of the open posting links the reviews on Glassdoor through a Google search (#334), only when the posting
// names the employer

const profile = {
  id: 'p', name: 'Alex', tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segreteria'] }],
  location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 20, allowedPlaces: [], allowRemote: false },
  hours: [], shiftsOk: false, exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [],
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
} as unknown as Profile;

const links = async (m: Partial<Match>) => {
  const $ = await render(match(m), profile, { open: true });
  return part($, 'Azienda').find('a').map((_, a) => $(a).attr('href')).get();
};

describe('the reviews of the employer (#334)', () => {
  it('are searched on Google by its name, with no site or Wikipedia page known too', async () => {
    const reviews = 'https://www.google.com/search?q=Bar%20%26%20Co%20recensioni%20Glassdoor';
    assert.deepEqual(await links({ employer: 'Bar & Co' }), [reviews]);
    assert.deepEqual(await links({ employer: 'Bar & Co', companySite: 'https://barandco.example' }), ['https://barandco.example', reviews]);
  });

  it('have no link when only the agency is known', async () => {
    assert.deepEqual(await links({ company: 'Orizzonti ApL', employer: null, publisher: 'Orizzonti ApL' }), []);
  });
});

describe('a posting freehire took from LinkedIn (#334)', () => {
  it('names LinkedIn as its origin, and is not said to come from a site that gathers postings', async () => {
    const $ = await render(match({ source: 'freehire', via: 'linkedin' }), profile, { open: true });
    assert.match(part($, 'Tutti i dati').text(), /Fonte: freehire, da LinkedIn/);
    assert.doesNotMatch($.root().text(), /raccoglie annunci/);
  });
});
