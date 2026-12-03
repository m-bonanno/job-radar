import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mayHaveStreet, mentionsPlace, normalize, textKey, townOf } from '../src/text.ts';

describe('mayHaveStreet', () => {
  const may = (s: string) => mayHaveStreet(normalize(s));

  it('finds street words', () => {
    assert.equal(may('Sede di lavoro: Via Roma 12, Rho'), true);
    assert.equal(may('presso il nostro punto vendita in Piazza Duomo'), true);
    assert.equal(may('Loc. Le Fornaci, zona industriale'), true);
  });

  it('ignores phrases that are not an address', () => {
    assert.equal(may('Gestione delle richieste via email e via telefono'), false);
    assert.equal(may('Contatti con i clienti via e-mail, chat e WhatsApp'), false);
    assert.equal(may('Azienda della grande distribuzione di beni di largo consumo'), false);
  });

  it('still finds an address next to those phrases', () => {
    assert.equal(may('Inviare il CV via email. Lavoro in Via Garibaldi 3'), true);
  });
});

describe('mentionsPlace', () => {
  it('finds the town as a whole word, whatever the case and accents', () => {
    assert.equal(mentionsPlace('Rossi Logistica Bergamo - Servizi logistici', 'Bergamo'), true);
    assert.equal(mentionsPlace('Rossi Logistics Inc., Ann Arbor, Michigan', 'Bergamo'), false);
    assert.equal(mentionsPlace('Il dialetto bergamasco', 'Bergamo'), false);
    assert.equal(mentionsPlace('Sede a Città di Castello', 'Citta di Castello'), true);
  });
});

describe('textKey', () => {
  const opening = 'Palestra in centro con sala pesi e corsi cerca un/a addetto/a accoglienza da inserire in reception: '
    + 'primo contatto per soci e iscritti, presentazione dei corsi e degli abbonamenti.';
  const key = textKey('Addetto/a accoglienza palestra', 'Rho (MI)', opening);
  it('is the same for a copy of the posting: another case, the snippet\'s dots, other spacing and what follows', () => {
    assert.ok(key);
    assert.equal(textKey('Addetto/a Accoglienza Palestra', 'Rho, Lombardia', `...${opening.replace(': ', ':')}`), key);
    assert.equal(textKey('Addetto/a accoglienza palestra', 'Rho', `${opening} Contratto part-time, sede in centro.`), key);
  });
  it('differs for another title, town or opening, and is null for a text too short to tell', () => {
    assert.notEqual(textKey('Istruttore/trice', 'Rho (MI)', opening), key);
    assert.notEqual(textKey('Addetto/a accoglienza palestra', 'Pavia', opening), key);
    assert.notEqual(textKey('Addetto/a accoglienza palestra', 'Rho (MI)', `Centro sportivo: ${opening}`), key);
    assert.equal(textKey('Barista', 'Rho', 'Bar cerca barista con esperienza.'), null);
    assert.equal(textKey('Barista', 'Rho', null), null);
  });
  it('takes the town a location starts with', () => {
    for (const location of ['Rho (MI)', 'Rho, Lombardia', 'Rho · Ibrido', ' rho ']) assert.equal(townOf(location), 'rho');
    assert.equal(townOf(null), '');
  });
});
