import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countryOf, postingLanguage, workModeOf } from '../src/workTags.ts';

// The fixed tags of a card (#212): how the job is done, Italy or abroad, the posting's language

describe('how the job is done', () => {
  it('takes «ibrido» from the posting, else remote from the source, else what the posting says', () => {
    assert.equal(workModeOf({ workMode: 'ibrido' }, 'Da remoto · Milano'), 'ibrido');
    assert.equal(workModeOf({ workMode: null }, 'Da remoto · Italy'), 'remoto');
    assert.equal(workModeOf(null, 'Da remoto'), 'remoto');
    // «sede di Vicenza» read as on site: the source said remote
    assert.equal(workModeOf({ workMode: 'sede' }, 'Da remoto · Vicenza'), 'remoto');
    assert.equal(workModeOf({ workMode: 'sede' }, 'Bergamo'), 'sede');
    assert.equal(workModeOf({ workMode: 'remoto' }, 'Milano'), 'remoto');
    assert.equal(workModeOf(null, 'Bergamo'), null);
    assert.equal(workModeOf(null, null), null);
  });
});

describe('Italy or abroad', () => {
  it('names a foreign country anywhere, and Italy or the open area only for a remote job', () => {
    assert.equal(countryOf('Da remoto · Spain', 'remoto'), 'Spagna');
    assert.equal(countryOf('Lugano, Svizzera', 'sede'), 'Svizzera');
    assert.equal(countryOf('Da remoto · Italy', 'remoto'), 'Italia');
    assert.equal(countryOf('Da remoto · Lombardia', 'remoto'), 'Italia');
    assert.equal(countryOf('Da remoto · Europe', 'remoto'), 'Europa');
    assert.equal(countryOf('Da remoto · EMEA', 'remoto'), 'Europa');
    assert.equal(countryOf('Da remoto · Worldwide', 'remoto'), 'Tutto il mondo');
  });

  it('says nothing when the location doesn\'t: an Italian town needs no tag', () => {
    assert.equal(countryOf('Bergamo', 'sede'), null);
    assert.equal(countryOf('Bergamo, BG', null), null);
    assert.equal(countryOf('Da remoto · Milano', 'remoto'), null);
    assert.equal(countryOf('Da remoto', 'remoto'), null);
    assert.equal(countryOf(null, 'remoto'), null);
    // An Italian region only names Italy for a remote job
    assert.equal(countryOf('Lombardia', 'sede'), null);
  });
});

describe('the posting\'s language', () => {
  const english = 'We are looking for a Backend Engineer to join our team. You will work with our product team and '
    + 'build the services of the company. Your skills: experience with the cloud, and the will to learn.';
  const german = 'Wir suchen eine Fachkraft für unser Team. Sie arbeiten mit der Abteilung und die Kunden, das ist '
    + 'eine Stelle bei einem Unternehmen mit Erfahrung und der Zukunft für Ihre Karriere.';
  const spanish = 'Buscamos una persona para nuestro equipo. Somos una empresa con experiencia y los clientes son '
    + 'importantes para nuestra empresa: tu trabajo será con las personas y los proyectos de trabajo.';
  const french = 'Nous recherchons pour notre entreprise un profil pour le poste de commercial. Vous travaillerez avec '
    + 'les clients et des partenaires, dans une équipe qui est sur votre région, pour notre croissance et les ventes.';
  const italian = 'Siamo un\'azienda di Bergamo e per il nostro ufficio cerchiamo una persona con esperienza nella '
    + 'gestione della segreteria e degli ordini. Offriamo contratto a tempo indeterminato e la sede è in centro.';

  it('tells English, German, Spanish and French from Italian', () => {
    assert.equal(postingLanguage(english), 'en');
    assert.equal(postingLanguage(german), 'de');
    assert.equal(postingLanguage(spanish), 'es');
    assert.equal(postingLanguage(french), 'fr');
    assert.equal(postingLanguage(italian), null);
  });

  it('says nothing for a text too short, or Italian with English words in it', () => {
    assert.equal(postingLanguage('Backend developer, team'), null);
    assert.equal(postingLanguage(null), null);
    const mixed = `${italian} Requisiti: skills in team work, problem solving. ${italian}`;
    assert.equal(postingLanguage(mixed), null);
  });
});
