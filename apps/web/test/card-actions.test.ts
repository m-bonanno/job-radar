import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { followUpLine, GONE_NOTE } from '../src/lib/matches.ts';
import { match } from './fixtures.ts';

// The buttons always on a card (#162, #248): the same ones on every card of a state, «Apri sul sito» in the same
// style on every card; once the posting was opened, a line of its own over them with «Ho inviato la candidatura», as on
// Telegram. The same words on a phone as on a computer (no word that only shows on one, none hidden from screen readers)
register('./tsx-loader.ts', import.meta.url);

async function render(component: 'CardActions' | 'FollowUp', props: object) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const mod = await import('../src/jobs/CardActions.tsx');
  return load(renderToStaticMarkup(createElement(mod[component] as never, { onChange: () => undefined, onVisit: () => undefined, ...props } as never)));
}
async function actions(component: 'CardActions' | 'FollowUp', props: object) {
  const $ = await render(component, props);
  return $('button').toArray().map((b) => ({ text: $(b).text().trim(), hidden: $(b).find('[aria-hidden="true"]:not(svg)').filter((_, e) => $(e).text() !== '').length }));
}
const labels = async (props: object) => (await actions('CardActions', props)).map((b) => b.text);
const line = async (props: object) => (await actions('FollowUp', props)).map((b) => b.text);

describe('the buttons on a card', () => {
  it('are the same before and after the posting was opened', async () => {
    assert.deepEqual(await labels({ m: match({ userState: 'new' }) }), ['Salva', 'Non mi interessa']);
    assert.deepEqual(await labels({ m: match({ userState: 'saved' }) }), ['Ho inviato la candidatura', 'Togli dai salvati']);
  });

  it('name an application put back by mistake for what it is, and keep «Ripristina» for the archive', async () => {
    assert.deepEqual(await labels({ m: match({ userState: 'applied' }) }), ['Non era una candidatura']);
    assert.deepEqual(await labels({ m: match({ userState: 'hidden' }) }), ['Ripristina']);
  });

  it('give «Apri sul sito» the same quiet style on every card, however good the match; it is the main one only in the open posting', async () => {
    const out = async (score: number, form: string) => (await render('CardActions', { m: match({ score }), form }))('a').attr('data-variant');
    for (const score of [92, 60, 30]) assert.deepEqual([await out(score, 'list'), await out(score, 'main'), await out(score, 'phone')], ['flat', 'primary', 'primary']);
  });

  it('show the words they are named by, on a phone too: nothing only for the eyes or only for screen readers', async () => {
    for (const userState of ['new', 'saved', 'applied'] as const) {
      for (const b of await actions('CardActions', { m: match({ userState }) })) assert.equal(b.hidden, 0, b.text);
      for (const b of await actions('FollowUp', { m: match({ userState }), visited: true, gone: false })) assert.equal(b.hidden, 0, b.text);
    }
  });
});

describe('the line over the buttons once the posting was opened', () => {
  it('asks whether the CV went, with «Ho inviato la candidatura» and «Non c\'è più: segna come scaduto»', async () => {
    const $ = await render('FollowUp', { m: match({ userState: 'new' }), visited: true, gone: false });
    assert.match($('.card-followup').text(), /^Hai mandato il CV\?/);
    assert.deepEqual(await line({ m: match({ userState: 'new' }), visited: true, gone: false }),
      ['Ho inviato la candidatura', "Non c'è più: segna come scaduto"]);
    // A saved posting has «Ho inviato la candidatura» among its buttons already
    assert.deepEqual(await line({ m: match({ userState: 'saved' }), visited: true, gone: false }), ["Non c'è più: segna come scaduto"]);
  });

  it('isn\'t there before, nor for an application or a posting in the archive', async () => {
    assert.equal((await render('FollowUp', { m: match({ userState: 'new' }), visited: false, gone: false }))('.card-followup').length, 0);
    for (const userState of ['applied', 'hidden', 'expired'] as const) {
      assert.equal(followUpLine({ userState }, true, true), null, userState);
    }
  });

  it('tells what to do with a posting its source no longer finds, opened or not', async () => {
    assert.deepEqual(followUpLine({ userState: 'saved' }, false, true), { note: GONE_NOTE, apply: false, expire: 'Segna come scaduto' });
    assert.match(GONE_NOTE, /^Forse non è più aperto: aprilo per controllare, e se non c'è più premi «Segna come scaduto»\.$/);
    const $ = await render('FollowUp', { m: match({ userState: 'new' }), visited: false, gone: true });
    assert.match($('.card-followup').attr('style')!, /--amber-soft/);
    assert.ok($('.card-followup').text().startsWith(GONE_NOTE));
  });
});
