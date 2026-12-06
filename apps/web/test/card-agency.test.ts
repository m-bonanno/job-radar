import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Match, Profile } from '../src/api.ts';
import { agencyHint } from '../../../shared/rules.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

// A posting through a staffing agency says so on the card (#232): «Azienda non indicata · tramite l'agenzia …», with
// what to ask the agency on its part, and «Azienda non indicata» once (JobCard.tsx, companyParts in shared/rules.ts)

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

/** The company line as the eyes read it, without the tooltips' text and what is only for screen readers */
function companyLine($: Awaited<ReturnType<typeof card>>): string {
  const first = $('.card-facts > span').first().clone();
  first.find('[role="tooltip"], .sr-only').remove();
  return first.text();
}

describe('a posting through a staffing agency on the card', () => {
  const viaAgency = match({ company: 'Orizzonti ApL', employer: null, publisher: 'Orizzonti ApL', trust: 65 });

  it('reads «Azienda non indicata · tramite l\'agenzia …», with what to ask the agency in a tooltip', async () => {
    const $ = await card(viaAgency);
    assert.equal(companyLine($), "Azienda non indicata · tramite l'agenzia Orizzonti ApL");
    assert.equal($('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(),
      "Annuncio pubblicato da un'agenzia per il lavoro: chiedi per quale azienda è il lavoro e chi ti assume, l'agenzia o l'azienda stessa.");
    assert.equal($('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(), agencyHint(null));
  });

  it('never says who hires: a headhunter\'s employer hires directly, a temp agency hires itself', async () => {
    // A search-and-selection name of the agencies' list: «tramite l'agenzia» (the Albo's word), no contract claim
    const recruiter = match({ company: 'Valli Hunters Group Srl', employer: null, publisher: 'Valli Hunters Group Srl', trust: 65, contract: 'Tempo indeterminato' });
    const $ = await card(recruiter, true);
    assert.equal(companyLine($), "Azienda non indicata · tramite l'agenzia Valli Hunters Group Srl");
    const said = $('.card-facts .via').closest('.tip').find('[role="tooltip"]').text() + $('.detail-box.company').text();
    assert.doesNotMatch(said, /contratto (?:è|sono) con l'agenzia|ti manda a lavorare|di solito/, said);
    assert.match(said, /chi ti assume, l'agenzia o l'azienda stessa/);
  });

  it('keeps a named employer or what the posting says about it', async () => {
    const named = await card(match({ ...viaAgency, employer: 'Bar Centrale' }));
    assert.equal(companyLine(named), "Bar Centrale · tramite l'agenzia Orizzonti ApL");
    assert.equal(named('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(),
      "Annuncio pubblicato da un'agenzia per il lavoro per conto di Bar Centrale: chiedi chi ti assume, l'agenzia o l'azienda stessa.");
    const about = await card(match({ ...viaAgency, employerAbout: 'studio professionale cliente' }));
    assert.equal(companyLine(about), "Azienda non indicata («studio professionale cliente») · tramite l'agenzia Orizzonti ApL");
  });

  it('calls another publisher by its name, as an agency or a job site it may be', async () => {
    const $ = await card(match({ company: 'Annunci Veloci', employer: null, publisher: 'Annunci Veloci', trust: 65 }));
    assert.equal(companyLine($), 'Azienda non indicata · tramite Annunci Veloci');
    assert.match($('.card-facts .via').closest('.tip').find('[role="tooltip"]').text(), /agenzia o sito di annunci/);
  });

  it('says «Azienda non indicata» once, on the company line, also for a publisher that may not keep it quiet (#248)', async () => {
    const $ = await card(match({ company: 'Selezioni Rapide', employer: null, publisher: 'Selezioni Rapide', trust: 60, anonymous: true }));
    const visible = $('li.card').clone();
    visible.find('[role="tooltip"], .sr-only').remove();
    assert.equal(visible.text().split('Azienda non indicata').length - 1, 1, visible.text());
    assert.equal(companyLine($), 'Azienda non indicata · tramite Selezioni Rapide');
  });

  it('says «Azienda non indicata» whenever the employer isn\'t named, with what the posting says about it, and what to ask', async () => {
    const $ = await card(match({
      company: 'Atlas Lavoro', employer: null, publisher: 'Atlas Lavoro', trust: 60, anonymous: true,
      employerAbout: 'importante azienda del settore alimentare con sede in provincia',
    }));
    assert.equal(companyLine($), 'Azienda non indicata («importante azienda del settore alimentare con sede…») · tramite Atlas Lavoro');
    const tip = $('.card-facts > span').first().find('.tip').first().find('[role="tooltip"]').text();
    assert.equal(tip, "L'annuncio dice: «importante azienda del settore alimentare con sede in provincia». Chiedi il nome dell'azienda prima di mandare il CV.");
    // Screen readers hear what to ask on the line itself (the card's tooltips aren't reached with Tab)
    assert.equal($('.card-facts > span').first().find('.sr-only').text(), ": chiedi il nome dell'azienda prima di mandare il CV");
    // Nothing known about who hires at all: said too
    assert.equal(companyLine(await card(match({ company: null, employer: null, publisher: null }))), 'Azienda non indicata');
  });

  it('tells in «Dettagli» what to ask the agency', async () => {
    const $ = await card(viaAgency, true);
    assert.match($('.detail-box.company').text(),
      /lo pubblica l'agenzia per il lavoro Orizzonti ApL\. Chiedi per quale azienda è il lavoro e chi ti assume, l'agenzia o l'azienda stessa\./);
  });
});
