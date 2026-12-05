import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';

// The search words of a profile: one chip for the two forms of a job name (#159). Invented words only.
register('./tsx-loader.ts', import.meta.url);

async function chips(terms: string[], words: string[]) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { TermsPicker } = await import('../src/profile/TermsPicker.tsx');
  const html = renderToStaticMarkup(createElement(TermsPicker, {
    terms, onChange: () => undefined, label: 'Ricerche', placeholder: '', suggestions: [{ words, related: true }],
  }));
  return load(html)('.suggestion').map((_, b) => load(b).text().trim()).get();
}

describe('the suggestions under the search words', () => {
  it('offer «cassiere/a» once, not cassiera and cassiere apart', async () => {
    assert.deepEqual(await chips([], ['cassiera', 'cassiere', 'banconista']), ['+ cassiere/a', '+ banconista']);
  });

  it('offer only the form still missing when the other is already there', async () => {
    assert.deepEqual(await chips(['cassiera'], ['cassiera', 'cassiere', 'banconista']), ['+ cassiere', '+ banconista']);
  });
});
