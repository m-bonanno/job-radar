import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { languageTag, placeText, workTags } from '../src/lib/workTags.ts';
import type { JobFacts, LanguageNeed } from '../src/api.ts';

// The fixed tags of a card (#212): how the job is done, Italy or abroad, the posting's language

describe('the tags on a card', () => {
  it('say how, where and in which language, in this order, only what is known', () => {
    const tags = workTags({ workMode: 'remoto', country: 'Spagna', language: 'en' });
    assert.deepEqual(tags.map((t) => t.text), ['Da remoto', 'Estero · Spagna', 'Annuncio in inglese']);
    assert.match(tags[1]!.tip, /all'estero \(Spagna\).*non è italiano/);
    assert.match(tags[2]!.tip, /scritto in inglese/);
    assert.deepEqual(workTags({ workMode: 'ibrido', country: null, language: null }).map((t) => t.text), ['Ibrido']);
    assert.deepEqual(workTags({ workMode: 'sede', country: null, language: 'de' }).map((t) => t.text), ['In sede', 'Annuncio in tedesco']);
    assert.deepEqual(workTags({ workMode: null, country: null, language: null }), []);
  });

  it('name Italy, Europe and the whole world as such', () => {
    const text = (country: string) => workTags({ workMode: 'remoto', country, language: null })[1]!.text;
    assert.equal(text('Italia'), 'Italia');
    assert.equal(text('Europa'), 'Europa');
    assert.equal(text('Tutto il mondo'), 'Tutto il mondo');
  });

  it('name the languages asked, the required ones first, two on a card and all in «Tutti i dati»', () => {
    const languages: LanguageNeed[] = [
      { lang: 'de', level: 'ottimo', plus: true },
      { lang: 'en', level: 'ottimo', plus: false },
      { lang: 'fr', level: null, plus: false },
    ];
    const facts = { languages } as JobFacts;
    const card = workTags({ workMode: null, country: null, language: null, facts });
    assert.deepEqual(card.map((t) => t.text), ['Inglese ottimo', 'Francese richiesto']);
    assert.deepEqual(workTags({ workMode: null, country: null, language: null, facts }, true).map((t) => t.text),
      ['Inglese ottimo', 'Francese richiesto', 'Tedesco gradito']);
    assert.equal(languageTag(languages[0]!).tip, 'Gradito, non obbligatorio: tedesco, livello ottimo (C1-C2, fluente).');
    assert.equal(languageTag(languages[2]!).tip, "Richiesto dall'annuncio: francese.");
  });

  it('say the posting\'s language only when it is not asked already, and Italian only on a posting in another language', () => {
    const en = { languages: [{ lang: 'en', level: 'buono', plus: false }] } as JobFacts;
    assert.deepEqual(workTags({ workMode: null, country: null, language: 'en', facts: en }).map((t) => t.text), ['Inglese buono']);
    const it = { languages: [{ lang: 'it', level: 'madrelingua', plus: false }] } as JobFacts;
    assert.deepEqual(workTags({ workMode: null, country: null, language: null, facts: it }), []);
    assert.deepEqual(workTags({ workMode: null, country: 'Spagna', language: 'en', facts: it }).map((t) => t.text),
      ['Estero · Spagna', 'Italiano madrelingua', 'Annuncio in inglese']);
    // Facts read before the languages were: nothing to say about them
    assert.deepEqual(workTags({ workMode: null, country: null, language: null, facts: {} as JobFacts }), []);
  });

  it('leave out of the place what the tags already say', () => {
    const remote = workTags({ workMode: 'remoto', country: 'Italia', language: null });
    assert.equal(placeText('Da remoto · Italy', remote), null);
    assert.equal(placeText('Da remoto · Milano', workTags({ workMode: 'remoto', country: null, language: null })), 'Milano');
    assert.equal(placeText('Da remoto', remote), null);
    // Without the tag the place keeps what it says
    assert.equal(placeText('Da remoto · Italy', []), 'Da remoto · Italy');
    assert.equal(placeText('Bergamo', workTags({ workMode: 'sede', country: null, language: null })), 'Bergamo');
    assert.equal(placeText(null, remote), null);
  });
});
