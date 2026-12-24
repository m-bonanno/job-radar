import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { BUCKETS } from '../../../shared/rules.ts';
import type { Match } from '../../../shared/types.ts';
import { searchLabel, searchWords } from '../src/lib/search.ts';
import { match } from './fixtures.ts';

register('./tsx-loader.ts', import.meta.url);

describe('the search over every list (#336)', () => {
  it('says where each list is, the archive\'s after the others', () => {
    assert.deepEqual(BUCKETS.map(searchLabel), ['Da vedere', 'Salvati', 'Candidature', 'Archivio · Nascosti da te',
      'Archivio · Scaduti', 'Archivio · Più vecchi di 21 giorni', 'Archivio · Esclusi dal profilo']);
  });

  it('waits for two characters', () => {
    for (const typed of ['', ' ', 'r', ' r ']) assert.equal(searchWords(typed), '');
    assert.equal(searchWords(' Rh'), 'rh');
  });

  it('says of a posting that only its text has the words, and of none that there is none', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('./markup.ts');
    const { SearchResults } = await import('../src/components/SearchBox.tsx');
    const shown = (words: string, list: Match[]) => load(renderToStaticMarkup(createElement(SearchResults, {
      words, onOpen: () => undefined,
      found: {
        groups: list.length ? [{ id: 'inbox', label: 'Da vedere', list, total: list.length }] : [], foundFor: words, total: list.length,
        waiting: false, failed: false, retry: () => undefined, more: () => undefined,
      },
    })));
    const $ = shown('magazzino', [match({ jobId: 'title', title: 'Magazziniere' }), match({ jobId: 'text', title: 'Contabile' })]);
    assert.deepEqual($('li').toArray().map((li) => $(li).text().includes('trovato nel testo')), [false, true]);
    assert.match(shown('excel', [])('body').text(), /Nessun annuncio con «excel»\./);
  });
});
