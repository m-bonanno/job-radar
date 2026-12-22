import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { newProfileMissing, withTyped } from '../src/lib/newProfile.ts';

// The new profile's form (#248): «Crea il profilo» never greyed out, a job typed and not added yet taken along, and
// what is missing said under the button (lib/newProfile.ts), and the form rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

const limit = { items: 3, length: 20 };

describe('a job typed and not added yet', () => {
  it('is added when the form is sent, several when parted by commas', () => {
    assert.deepEqual(withTyped([], 'Magazziniere/a', limit), ['Magazziniere/a']);
    assert.deepEqual(withTyped(['Cassiere/a'], ' Commesso/a , Barista ', limit), ['Cassiere/a', 'Commesso/a', 'Barista']);
    assert.deepEqual(withTyped(['Cassiere/a'], '  ', limit), ['Cassiere/a']);
  });

  it('leaves out repeats, words too long and words past the limit', () => {
    assert.deepEqual(withTyped(['Cassiere/a'], 'cassiere/a', limit), ['Cassiere/a']);
    assert.deepEqual(withTyped([], 'x'.repeat(21), limit), []);
    assert.deepEqual(withTyped(['a', 'b', 'c'], 'd', limit), ['a', 'b', 'c']);
  });
});

describe('what is still missing', () => {
  it('is the first empty field in the form\'s order, with where to fix it', () => {
    assert.deepEqual(newProfileMissing({ name: ' ', town: '', queries: [] })?.field, 'name');
    assert.match(newProfileMissing({ name: '', town: '', queries: [] })!.text, /nome di chi cerca lavoro/);
    assert.deepEqual(newProfileMissing({ name: 'Alex Prova', town: '', queries: [] })?.field, 'town');
    const queries = newProfileMissing({ name: 'Alex Prova', town: 'Borgo Prova', queries: [] });
    assert.equal(queries?.field, 'queries');
    assert.match(queries!.text, /premi Invio, o tocca un suggerimento/);
    assert.equal(newProfileMissing({ name: 'Alex Prova', town: 'Borgo Prova', queries: ['Barista'] }), null);
  });
});

describe('the new profile\'s form', () => {
  it('keeps «Crea il profilo» pressable while fields are empty, so it can say what is missing', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { NewProfile } = await import('../src/profile/NewProfile.tsx');
    const none = () => undefined;
    const $ = load(renderToStaticMarkup(createElement(NewProfile, { first: true, manage: true, onCreated: none, onCancel: none })));
    const submit = $('button[type=submit]');
    assert.equal(submit.length, 1);
    assert.ok(!submit.is('[disabled], [aria-disabled=true]'));
    assert.ok($('form').is('[novalidate]'), 'the page says what is missing, not the browser');
    assert.equal($('h2.page-title').length, 1);
  });
});
