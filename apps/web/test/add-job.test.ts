import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { Profile } from '../src/api.ts';
import { addedText, canAdd } from '../src/lib/addJob.ts';

register('./tsx-loader.ts', import.meta.url);

// «Aggiungi un annuncio». A profile with no AI at all (#229) adds a posting from its link only, with the page's own
// data: the form says so, instead of a refusal once sent.

const profile = { id: 'p', name: 'Alex' } as unknown as Profile;

async function form(noAi: boolean) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { AddJob } = await import('../src/jobs/AddJob.tsx');
  return load(renderToStaticMarkup(createElement(AddJob, { profile, noAi, onClose: () => {}, onAdded: () => {} })));
}

describe('«Aggiungi un annuncio» without an AI', () => {
  it('asks for the link only, and says that the copied text needs an AI', async () => {
    const $ = await form(true);
    assert.equal($('textarea').length, 0);
    assert.notEqual($('input[type="url"]').attr('required'), undefined);
    assert.equal($('label.field span').text(), "Link dell'annuncio");
    assert.match($('.hint').text(), /^Senza un'AI leggo solo i dati che la pagina dell'annuncio dichiara/);
    assert.match($('.hint').text().replace(/\s+/g, ' '), /Per aggiungere un annuncio dal testo copiato serve un'AI\.$/);
  });

  it('with an AI, still takes the pasted text, the link optional', async () => {
    const $ = await form(false);
    assert.equal($('textarea').length, 1);
    assert.equal($('input[type="url"]').attr('required'), undefined);
    assert.match($('.field span').last().text(), /Link \(facoltativo\)/);
  });

  it('lets «Aggiungi» go only with a link, the text alone not enough', () => {
    assert.equal(canAdd('Cercasi segretario/a a Rho', '', true), false);
    assert.equal(canAdd('', ' https://example.com/annuncio ', true), true);
    assert.equal(canAdd('Cercasi segretario/a a Rho', '', false), true);
    assert.equal(canAdd(' ', ' ', false), false);
  });

  it('says the posting has no score, never that the AI is scoring it', () => {
    assert.equal(addedText('Segretario/a', 'pending', true), 'Aggiunto: «Segretario/a». Lo trovi tra gli annunci da vedere, senza punteggio.');
    assert.match(addedText('Segretario/a', 'pending', false), /L'AI lo sta valutando/);
    assert.equal(addedText('Segretario/a', 'scored', false), 'Aggiunto: «Segretario/a». Lo trovi tra gli annunci.');
  });
});
