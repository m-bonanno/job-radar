import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  companyCore, dedupKey, mayBeSameText, mayHaveStreet, mentionsPlace, namedPlace, namesPlace, normalize, textKey, titleCore, townOf, withFields,
} from '../src/text.ts';

describe('withFields', () => {
  it('leaves the first half of the text to the description, however long the fields', () => {
    assert.equal(withFields('x'.repeat(6000), 'y'.repeat(25_000)), `${'x'.repeat(6000)}\n\n${'y'.repeat(25_000)}`);
    assert.equal(withFields('x'.repeat(15_000), 'y'.repeat(25_000)), `${'x'.repeat(10_000)}…\n\n${'y'.repeat(25_000)}`);
    assert.equal(withFields('', ''), undefined);
  });
});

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

describe('dedupKey', () => {
  const key = dedupKey('a:1', 'Addetti/e vendita reparto pescheria - Punto vendita di Rho', 'Market', 'Rho (MI)');
  it('is the same however a job site writes the province at the end of the title or the company\'s legal form', () => {
    assert.equal(dedupKey('b:2', 'ADDETTI/E VENDITA REPARTO PESCHERIA - Punto Vendita di RHO (MI)', 'Market Italia S.p.A.', 'Rho, Lombardia'), key);
    assert.equal(dedupKey('c:3', 'Addetti/e vendita reparto pescheria - Punto vendita di Rho(MI)', 'MARKET SRL', 'Rho'), key);
    assert.equal(titleCore('Commesso/a (part-time)'), 'commesso a part time');
    assert.equal(companyCore('Rossi S.r.l.s.'), 'rossi');
    assert.equal(companyCore('Italia S.p.A.'), 'italia s p a');
  });
  it('differs for another town, title or company, and is the job\'s own id without a company', () => {
    assert.notEqual(dedupKey('b:2', 'Addetti/e vendita reparto pescheria - Punto vendita di Rho', 'Market', 'Pavia'), key);
    assert.notEqual(dedupKey('b:2', 'Addetti/e reparto gastronomia - Punto vendita di Rho', 'Market', 'Rho'), key);
    assert.notEqual(dedupKey('b:2', 'Addetti/e vendita reparto pescheria - Punto vendita di Rho', 'Supermarket', 'Rho'), key);
    assert.equal(dedupKey('b:2', 'Commesso/a', undefined, 'Rho'), 'b:2');
  });
  it('keeps a remote role apart for each country it is open to', () => {
    const italy = dedupKey('a:1', 'Backend Developer', 'Alfa', 'Da remoto · Italy');
    assert.equal(dedupKey('b:2', 'Backend Developer', 'Alfa', 'Da remoto · Bardi, Italy'), italy);
    assert.notEqual(dedupKey('b:2', 'Backend Developer', 'Alfa', 'Da remoto · South Africa'), italy);
    assert.notEqual(dedupKey('b:2', 'Backend Developer', 'Alfa', 'Da remoto'), italy);
  });
});

describe('namesPlace', () => {
  it('finds the place however it is written: in small letters where a place is meant, with an article, without its accent', () => {
    for (const [place, text] of [
      ['Monza', 'SEDE DI LAVORO: MONZA'], ['Monza', 'cerco barista per locale a monza centro'], ['Monza', 'negozio: monza (mb)'],
      ['Monza', 'Colloqui in corso. Monza, zona stadio'], ['Monza', 'Selezioni in corso\nMonza'], ['Monza', 'Via Monza 3, Monza'],
      ["L'Aquila", "Sede: l’Aquila"], ['San Donato', 'presso san Donato'], ['Cantu', 'Sede: Cantù'], ['Cantù', "CANTU'"],
      ['San Dona di Piave', 'San Donà di Piave'], ['Fiera', 'zona fiera'], ['Pero', 'Negozio di Pero (MI)'],
    ] as const) assert.ok(namesPlace(text, place), `${place}: ${text}`);
  });

  it('is not misled by a street, an everyday word or a word that only an accent tells apart', () => {
    for (const [place, text] of [
      ['Monza', 'in Viale Monza 120'], ['Monza', 'IN V.LE MONZA'], ['Lodi', 'P.zza Lodi'], ['Opera', "l'azienda opera nel settore"],
      ['Centro', 'in un centro commerciale'], ['Pero', 'Però è gradita'], ['Pero', "PERO' È GRADITA"], ['Meta', 'a metà giornata'], ['', 'Rho'],
    ] as const) assert.ok(!namesPlace(text, place), `${place}: ${text}`);
  });
});

describe('mayBeSameText', () => {
  const opening = 'Agenzia Prova, filiale di Rho, da vent\'anni accanto alle persone e alle aziende, ricerca per importante azienda cliente '
    + 'del territorio, solida realtà del settore, una persona da inserire subito nel proprio gruppo di lavoro.';
  const warehouse = `${opening} Rif. 1201: 2 posti in magazzino dal 12 gennaio, carico e scarico, inventario, patentino del muletto.`;

  it('takes for one a repost with a few words changed, and part of the text', () => {
    assert.ok(mayBeSameText(warehouse, warehouse.replace('1201', '1388').replace('2 posti', '3 posti').replace('12 gennaio', '19 gennaio')));
    assert.ok(mayBeSameText(`...${warehouse.slice(150)}`, warehouse));
    assert.ok(mayBeSameText(null, warehouse));
  });

  it('tells apart two openings that start with the same words', () => {
    assert.ok(!mayBeSameText(warehouse, `${opening} Rif. 1202: 2 posti alla cassa di un supermercato, turni anche la domenica, contratto di tre mesi.`));
  });
});

describe('namedPlace', () => {
  const places = [
    { name: 'Santa Giulia' }, { name: 'Ponte Lambro' }, { name: 'Lambro' }, { name: 'Bettola' }, { name: 'Cologno Monzese' },
    { name: 'Niguarda' }, { name: 'Centro' }, { name: 'Lodi' }, { name: 'Opera' },
  ];
  const place = (title: string, text = '', own = 'Milano') => namedPlace(title, text, places, own)?.name ?? null;
  it('takes the district or village the title names', () => {
    assert.equal(place('Addetti/e vendita - Punto vendita di MILANO SANTA GIULIA (MI)'), 'Santa Giulia');
    assert.equal(place('Personale punto vendita di PONTE LAMBRO (MI)'), 'Ponte Lambro');
    assert.equal(place('Addetto/a vendite Bettola di Cologno Monzese(MI)', '', 'Cologno Monzese'), 'Bettola');
  });
  it('else the one place the text names', () => {
    assert.equal(place('Commesso/a', 'Ricerchiamo per il punto vendita situato a Niguarda un/a commesso/a.'), 'Niguarda');
    assert.equal(place('Commesso/a', 'Negozio in centro, vicino a Lodi.'), 'Lodi');
  });
  it('takes none when several are named, only the job\'s own town, a street or an everyday name', () => {
    assert.equal(place('Commesso/a', 'Punti vendita a Niguarda, Bettola e Ponte Lambro.'), null);
    assert.equal(place('Commesso/a Cologno Monzese', '', 'Cologno Monzese'), null);
    assert.equal(place('Commesso/a', 'Sede di lavoro: Via Bettola 12.'), null);
    assert.equal(place('Commesso/a', 'Negozio in centro.'), null);
    assert.equal(place('Commesso/a', "L'azienda opera nel settore alimentare."), null);
    assert.equal(place('Commesso/a', 'Sede di lavoro: V.le Lodi 3.'), null);
  });
  it('prefers the title to the text', () => {
    assert.equal(place('Commesso/a Niguarda', 'Il gruppo ha negozi anche a Bettola e Ponte Lambro.'), 'Niguarda');
  });
});
