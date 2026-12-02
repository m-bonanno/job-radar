import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mayHaveStreet, mentionsPlace, normalize } from '../src/text.ts';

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
