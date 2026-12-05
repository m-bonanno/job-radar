import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { match } from './fixtures.ts';

// The buttons always on a card (#162): «Ho inviato la candidatura» once the posting was opened, as on Telegram, and
// the same words on a phone as on a computer (no word that only shows on one, none hidden from screen readers)
register('./tsx-loader.ts', import.meta.url);

async function actions(props: object) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { CardActions } = await import('../src/jobs/CardActions.tsx');
  const $ = load(renderToStaticMarkup(createElement(CardActions, { onChange: () => undefined, onVisit: () => undefined, ...props } as never)));
  return $('button').toArray().map((b) => ({ text: $(b).text().trim(), hidden: $(b).find('[aria-hidden="true"]:not(svg)').length }));
}
const labels = async (props: object) => (await actions(props)).map((b) => b.text);

/** The classes of «Apri annuncio» */
async function openLink(props: object) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { CardActions } = await import('../src/jobs/CardActions.tsx');
  const $ = load(renderToStaticMarkup(createElement(CardActions, { onChange: () => undefined, onVisit: () => undefined, ...props } as never)));
  return $('a.btn').attr('class')!.split(/\s+/);
}

describe('the buttons on a card', () => {
  it('offer «Ho inviato la candidatura» on a posting to look at once it was opened, before «Segna come scaduto»', async () => {
    assert.deepEqual(await labels({ m: match({ userState: 'new' }), visited: false }), ['Salva', 'Non mi interessa']);
    assert.deepEqual(await labels({ m: match({ userState: 'new' }), visited: true }),
      ['Salva', 'Non mi interessa', 'Ho inviato la candidatura', 'Segna come scaduto']);
    assert.deepEqual(await labels({ m: match({ userState: 'saved' }), visited: true }),
      ['Ho inviato la candidatura', 'Togli dai salvati', 'Segna come scaduto']);
  });

  it('name an application put back by mistake for what it is, and keep «Ripristina» for the archive', async () => {
    assert.deepEqual(await labels({ m: match({ userState: 'applied' }), visited: true }), ['Non era una candidatura']);
    assert.deepEqual(await labels({ m: match({ userState: 'hidden' }), visited: false }), ['Ripristina']);
  });

  it('make «Apri annuncio» the strong button only on the card the list chose (#161)', async () => {
    const m = match({ score: 92 });
    assert.ok((await openLink({ m, strong: true, visited: false })).includes('primary'));
    assert.ok(!(await openLink({ m, strong: false, visited: false })).includes('primary'));
  });

  it('show the words they are named by, on a phone too: nothing only for the eyes or only for screen readers', async () => {
    for (const userState of ['new', 'saved', 'applied'] as const) {
      for (const b of await actions({ m: match({ userState }), visited: true })) assert.equal(b.hidden, 0, b.text);
    }
  });
});
