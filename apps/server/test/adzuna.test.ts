import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { type AdzunaJob, mapAdzunaJob } from '../src/sources/adzuna.ts';
import { parsePay } from '../../../shared/pay.ts';
import { isPartTime } from '../../../shared/rules.ts';

// Sample in the documented shape of GET /v1/api/jobs/it/search/1 (fictional postings)
const sample = JSON.parse(readFileSync(new URL('./fixtures/adzuna-search.json', import.meta.url), 'utf8')) as { results: AdzunaJob[] };
const [office, shop, bare] = sample.results.map(mapAdzunaJob);

describe('mapAdzunaJob', () => {
  it('maps the fields of a full posting', () => {
    assert.deepEqual(office, {
      source: 'adzuna',
      sourceId: '4987654321',
      title: 'Segretario/a amministrativo/a',
      company: 'Studio Esempio Srl',
      location: 'Città di Esempio, Provincia di Esempio',
      description: 'Studio professionale cerca segretario/a per gestione agenda, centralino e archivio. Richiesta conoscenza del pacchetto Office…',
      url: 'https://www.adzuna.it/land/ad/4987654321?se=example&v=example',
      postedAt: '2026-11-30T09:15:42Z',
      salary: '24.000 - 28.001 €/anno',
      contract: 'Tempo indeterminato, Full time',
    });
  });

  it('gives a yearly salary the pay parser understands', () => {
    assert.deepEqual(parsePay(office!.salary!), { min: 24000, max: 28001, period: 'year', net: null });
  });

  it('drops salaries Adzuna only estimated and maps part-time contracts', () => {
    assert.equal(shop!.sourceId, '4987650000');
    assert.equal(shop!.salary, undefined);
    assert.equal(shop!.contract, 'Tempo determinato, Part time');
    assert.equal(isPartTime({ contract: shop!.contract, title: shop!.title }), true);
  });

  it('leaves missing fields out', () => {
    assert.equal(bare!.company, undefined);
    assert.equal(bare!.location, undefined);
    assert.equal(bare!.description, undefined);
    assert.equal(bare!.contract, undefined);
    assert.equal(bare!.salary, '18.000 €/anno');
  });
});
