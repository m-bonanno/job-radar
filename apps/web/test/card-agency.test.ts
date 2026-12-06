import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { AGENCY_HINT } from '../../../shared/rules.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// A posting through a staffing agency says so on the card (#232): «Azienda non indicata · tramite l'agenzia …», with
// what that means on the agency's part, and «Azienda non indicata» once (JobCard.tsx, companyParts in shared/rules.ts)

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

/** The company line as read, without the tooltips' text */
function companyLine($: Awaited<ReturnType<typeof card>>): string {
  const first = $('.card-facts > span').first().clone();
  first.find('[role="tooltip"]').remove();
  return first.text();
}

describe('a posting through a staffing agency on the card', () => {
  const viaAgency = match({ company: 'Orizzonti ApL', employer: null, publisher: 'Orizzonti ApL', trust: 65 });

  it('reads «Azienda non indicata · tramite l\'agenzia …», with what the agency does in a tooltip', async () => {
    const $ = await card(viaAgency);
    assert.equal(companyLine($), "Azienda non indicata · tramite l'agenzia Orizzonti ApL");
    assert.equal($('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(), AGENCY_HINT);
    assert.match(AGENCY_HINT, /il colloquio e il contratto sono con l'agenzia/);
  });

  it('keeps a named employer or what the posting says about it', async () => {
    const named = await card(match({ ...viaAgency, employer: 'Bar Centrale' }));
    assert.equal(companyLine(named), "Bar Centrale · tramite l'agenzia Orizzonti ApL");
    assert.match(named('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(), /Qui l'azienda è Bar Centrale\.$/);
    const about = await card(match({ ...viaAgency, employerAbout: 'studio professionale cliente' }));
    assert.equal(companyLine(about), "Studio professionale cliente · tramite l'agenzia Orizzonti ApL");
  });

  it('calls another publisher by its name, as an agency or a job site it may be', async () => {
    const $ = await card(match({ company: 'Annunci Veloci', employer: null, publisher: 'Annunci Veloci', trust: 65 }));
    assert.equal(companyLine($), 'Azienda non indicata · tramite Annunci Veloci');
    assert.match($('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(), /agenzia o sito di annunci/);
  });

  it('says «Azienda non indicata» once when the trust tag says it', async () => {
    const $ = await card(match({ company: 'Selezioni Rapide', employer: null, publisher: 'Selezioni Rapide', trust: 60, anonymous: true }));
    const visible = $('.card-head, .card-facts').clone();
    visible.find('[role="tooltip"]').remove();
    assert.equal(visible.text().split('Azienda non indicata').length - 1, 1, visible.text());
    assert.equal(companyLine($), 'Pubblicato da Selezioni Rapide');
  });

  it('tells in «Dettagli» that the interview and the contract are with the agency', async () => {
    const $ = await card(viaAgency, true);
    assert.match($('.detail-box.company').text(), /lo pubblica l'agenzia per il lavoro Orizzonti ApL, a cui puoi chiederlo\. Di solito il colloquio/);
  });
});
