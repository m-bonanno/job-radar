import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readJobPage } from '../src/sources/page.ts';

describe('readJobPage', () => {
  it('reads a schema.org JobPosting from JSON-LD', () => {
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, {
        '@type': 'JobPosting', title: 'Segretario/a di direzione', datePosted: '2026-11-20',
        hiringOrganization: { '@type': 'Organization', name: 'Rossi Srl' },
        jobLocation: { '@type': 'Place', address: { addressLocality: 'Corciano', addressRegion: 'PG' } },
        employmentType: ['FULL_TIME'], description: '<p>Gestione <b>agenda</b> e telefono.</p>',
        baseSalary: { currency: 'EUR', value: { minValue: 1400, maxValue: 1600, unitText: 'MONTH' } },
      }],
    })}</script></head><body><h1>Altro titolo</h1></body></html>`;
    assert.deepEqual(readJobPage(html), {
      title: 'Segretario/a di direzione', company: 'Rossi Srl', location: 'Corciano, PG',
      description: 'Gestione agenda e telefono.', salary: '1400 - 1600 €/mese', contract: 'FULL_TIME', postedAt: '2026-11-20',
    });
  });

  it('falls back to the main text without scripts and menus', () => {
    const page = readJobPage('<html><body><nav>Menu</nav><main><h1>Commessa</h1><p>Negozio in centro.</p></main><script>x()</script></body></html>');
    assert.equal(page.title, 'Commessa');
    assert.match(page.description!, /Commessa\s*Negozio in centro\./);
    assert.doesNotMatch(page.description!, /Menu|x\(\)/);
  });
});
