import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readJobPage } from '../src/sources/page.ts';

describe('readJobPage', () => {
  // parse5 before 8.1.1 threw on it (GHSA-wp8c-jm64-5g84): package.json's overrides keep cheerio on a fixed one
  it('reads a page with two stray low surrogates in a row', () => {
    assert.equal(readJobPage('<h1>Commesso/a \uDC00\uDC00</h1>').title?.startsWith('Commesso/a'), true);
  });

  it('refuses a page built to keep the server busy: nested without end, or with a row too long', () => {
    for (const html of ['<div>'.repeat(20_000), '<br>'.repeat(100_000)]) {
      assert.throws(() => readJobPage(html), /too long to search/);
    }
  });

  it('reads a page nested deeper than a browser shows, and far bigger than most', () => {
    const row = `<section>${'<p>Negozio in centro.</p>'.repeat(20)}</section>`;
    const page = readJobPage(`${'<div>'.repeat(600)}<h1>Commesso/a</h1>${row.repeat(3000)}`);
    assert.equal(page.title, 'Commesso/a');
    assert.equal(page.description?.startsWith('Commesso/aNegozio in centro.'), true);
  });

  it('reads a schema.org JobPosting from JSON-LD', () => {
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, {
        '@type': 'JobPosting', title: 'Segretario/a di direzione', datePosted: '2026-11-20',
        hiringOrganization: { '@type': 'Organization', name: 'Rossi Srl' },
        jobLocation: { '@type': 'Place', address: { addressLocality: 'Rho', addressRegion: 'MI' } },
        employmentType: ['FULL_TIME'], description: '<p>Gestione <b>agenda</b> e telefono.</p>',
        baseSalary: { currency: 'EUR', value: { minValue: 1400, maxValue: 1600, unitText: 'MONTH' } },
      }],
    })}</script></head><body><h1>Altro titolo</h1></body></html>`;
    assert.deepEqual(readJobPage(html), {
      title: 'Segretario/a di direzione', company: 'Rossi Srl', location: 'Rho, MI',
      description: 'Gestione agenda e telefono.', salary: '1400 - 1600 €/mese', contract: 'Tempo pieno', postedAt: '2026-11-20',
      structured: true,
    });
  });

  it('keeps the currency of a pay that is not in euro', () => {
    const salary = (currency: string) => readJobPage(`<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting', title: 'Segretario/a', baseSalary: { currency, value: { minValue: 60000, maxValue: 70000, unitText: 'YEAR' } },
    })}</script>`).salary;
    assert.deepEqual(['EUR', 'CHF'].map(salary), ['60000 - 70000 €/anno', '60000 - 70000 CHF/anno']);
  });

  it('says the employment types in Italian, keeping the ones it does not know as written', () => {
    const page = (employmentType: unknown) => readJobPage(`<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting', title: 'Commesso/a', employmentType,
    })}</script>`);
    assert.equal(page(['PART_TIME', 'TEMPORARY']).contract, 'Part-time, Tempo determinato');
    assert.equal(page('full-time').contract, 'Tempo pieno');
    assert.equal(page('Apprendistato').contract, 'Apprendistato');
    assert.equal(page(undefined).contract, undefined);
  });

  it('falls back to the main text without scripts and menus', () => {
    const page = readJobPage('<html><body><nav>Menu</nav><main><h1>Commessa</h1><p>Negozio in centro.</p></main><script>x()</script></body></html>');
    assert.equal(page.structured, false);
    assert.equal(page.title, 'Commessa');
    assert.match(page.description!, /Commessa\s*Negozio in centro\./);
    assert.doesNotMatch(page.description!, /Menu|x\(\)/);
  });
});
