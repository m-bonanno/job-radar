import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterJob as filterRule } from '../src/filters.ts';
import { filterText } from '../../../shared/rules.ts';
import type { Profile } from '../../../shared/types.ts';

const profile: Profile = {
  id: 'test',
  name: 'Test',
  location: {
    label: 'Bologna',
    searchWhere: 'Bologna',
    radiusKm: 15,
    allowedPlaces: ['Bologna', 'Casalecchio di Reno'],
    blockedPlaces: ['Borgo Panigale'],
    allowRemote: true,
  },
  tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretaria'] }],
  hours: [],
  shiftsOk: false,
  exclude: { keywords: ['porta a porta', 'provvigion*'] },
  languages: '',
  notes: '',
  cvFiles: [],
  notify: { telegram: false, minScore: 75 },
};

const job = (j: { title?: string; location?: string | null; description?: string }) => ({ title: 'Segretaria', ...j });
/** The reason a job was discarded, as the card shows it */
const filterJob = (...args: Parameters<typeof filterRule>) => {
  const f = filterRule(...args);
  return f && filterText(f);
};

describe('filterJob', () => {
  it('says which rule discarded a job and the word or place that decided it', () => {
    assert.deepEqual(filterRule(job({ location: 'Bologna', description: 'Compenso a provvigioni' }), profile), { kind: 'keyword', value: 'provvigion' });
    assert.deepEqual(filterRule(job({ location: 'Borgo Panigale, Bologna' }), profile), { kind: 'blocked-place', value: 'Borgo Panigale' });
    assert.deepEqual(filterRule(job({ location: 'Modena' }), profile), { kind: 'out-of-area', value: 'Modena' });
  });

  it('passes a job in an accepted place', () => {
    assert.equal(filterJob(job({ location: 'Casalecchio di Reno (BO)' }), profile), null);
  });

  it('rejects excluded words, also with a wildcard ending', () => {
    assert.match(filterJob(job({ location: 'Bologna', description: 'Vendita porta a porta' }), profile)!, /porta a porta/);
    assert.match(filterJob(job({ location: 'Bologna', description: 'Compenso a provvigioni' }), profile)!, /provvigion/);
  });

  it('rejects excluded places, also when only the description names them', () => {
    assert.match(filterJob(job({ location: 'Borgo Panigale, Bologna' }), profile)!, /Zona esclusa/);
    assert.match(filterJob(job({ location: 'Bologna', description: 'Sede a Borgo Panigale' }), profile)!, /zona esclusa/);
  });

  it('does not take a street, an everyday word or another accent for an excluded place', () => {
    const p = { ...profile, location: { ...profile.location, blockedPlaces: ['Ferrara', 'Opera', 'Pero', 'Centro'] } };
    const inTown = (description: string) => filterJob(job({ location: 'Bologna', description }), p);
    for (const text of ['Sede: Viale Ferrara 12.', 'NEGOZIO IN C.SO FERRARA 3', "L'azienda opera nel settore edile.", 'Però non serve esperienza.', 'In un centro commerciale.']) {
      assert.equal(inTown(text), null, text);
    }
    assert.match(inTown('Uffici in Viale Ferrara e a Ferrara.')!, /zona esclusa: Ferrara/);
    assert.match(inTown('SEDE DI LAVORO: PERO (MI)')!, /zona esclusa: Pero/);
    // The same in the place the source gives, where small letters are enough
    const at = (location: string) => filterJob(job({ location }), p);
    assert.equal(at('Viale Ferrara 12, Bologna'), null);
    assert.match(at('ferrara')!, /zona esclusa: Ferrara/i);
  });

  it('takes an excluded town typed with its province for the one a location starts with, not for the province', () => {
    const milan = { ...profile, location: { ...profile.location, searchWhere: 'Milano', allowedPlaces: ['Milano'], blockedPlaces: ['Sesto San Giovanni (MI)', 'Milano (MI)'] } };
    assert.deepEqual(filterRule(job({ location: 'Sesto San Giovanni, Milano' }), milan), { kind: 'blocked-place', value: 'Sesto San Giovanni (MI)' });
    assert.equal(filterRule(job({ location: 'Rho, Milano' }), milan), null);
    assert.equal(filterRule(job({ location: 'Milano, Lombardia' }), milan), null, 'accepted: only where the province is written');
  });

  it('leaves a whole region or "Italia" to the AI', () => {
    assert.equal(filterJob(job({ location: 'Emilia-Romagna, Italia' }), profile), null);
    assert.equal(filterJob(job({ location: 'Umbria' }), profile), null);
  });

  it('rejects other towns, unless remote work is fine', () => {
    assert.match(filterJob(job({ location: 'Modena' }), profile)!, /Fuori zona/);
    assert.equal(filterJob(job({ location: 'Da remoto' }), profile), null);
    assert.match(filterJob(job({ location: 'Da remoto' }), { ...profile, location: { ...profile.location, allowRemote: false } })!, /Fuori zona/);
  });

  it('keeps only remote jobs when the profile wants remote work only', () => {
    const remoteOnly = { ...profile, travel: { modes: [], remoteOnly: true } };
    assert.match(filterJob(job({ location: 'Bologna' }), remoteOnly)!, /Non da remoto/);
    assert.equal(filterJob(job({ location: 'Full remote' }), remoteOnly), null);
  });

  it('passes a job without a location (judged by the AI)', () => {
    assert.equal(filterJob(job({ location: null }), profile), null);
  });
});

describe('the language a posting is written in (#260)', () => {
  const german = 'Wir suchen eine Assistenz für unser Team. Sie haben Erfahrung mit Office und sind ein Organisationstalent. '
    + 'Die Stelle ist in Vollzeit, mit flexiblen Arbeitszeiten und einem modernen Unternehmen, bei dem Sie wachsen.';
  const italian = 'Cerchiamo un/a segretario/a per la nostra sede di Bologna. Esperienza di almeno due anni nella gestione '
    + 'della posta e delle telefonate. Offriamo contratto a tempo indeterminato e un ambiente di lavoro sereno.';
  const skipping = (languages: Profile['exclude']['languages']) => ({ ...profile, exclude: { ...profile.exclude, languages } });

  it('leaves out a posting in a language the profile does not read, and says it in Italian', () => {
    const f = filterRule(job({ location: 'Bologna', description: german }), skipping(['de']));
    assert.deepEqual(f, { kind: 'language', value: 'de' });
    assert.equal(filterText(f!), 'Scritto in tedesco');
  });

  it('keeps it with no rule, with other languages left out, and keeps Italian and short texts always', () => {
    assert.equal(filterRule(job({ location: 'Bologna', description: german }), profile), null);
    assert.equal(filterRule(job({ location: 'Bologna', description: german }), skipping(['en', 'fr'])), null);
    assert.equal(filterRule(job({ location: 'Bologna', description: italian }), skipping(['en', 'de', 'fr', 'es'])), null);
    assert.equal(filterRule(job({ location: 'Bologna', description: 'Sie und wir' }), skipping(['de'])), null);
    assert.equal(filterRule(job({ location: 'Bologna' }), skipping(['de'])), null);
  });

  it('comes after the excluded words, which say more', () => {
    const f = filterRule(job({ location: 'Bologna', description: `${german} Provvigioni.` }), skipping(['de']));
    assert.equal(f?.kind, 'keyword');
  });

  it('leaves out a posting that asks for a language the profile does not read, in any language', () => {
    const f = filterRule(job({ location: 'Bologna', description: `${italian} Richiesto tedesco fluente.` }), skipping(['de']));
    assert.deepEqual(f, { kind: 'foreign-language', value: 'de' });
    assert.equal(filterText(f!), 'Chiede la conoscenza di tedesco');
    assert.equal(filterRule(job({ location: 'Bologna', description: `${italian} Ottima conoscenza dell'inglese.` }), skipping(['en']))?.kind, 'foreign-language');
    assert.equal(filterRule(job({ location: 'Bologna', description: `${italian} German (C1) required.` }), skipping(['de']))?.kind, 'foreign-language');
  });

  it('keeps a posting that only names a language, with no rule set', () => {
    assert.equal(filterRule(job({ location: 'Bologna', description: `${italian} Il tedesco è un plus.` }), skipping(['de'])), null);
    assert.equal(filterRule(job({ location: 'Bologna', description: `${italian} Richiesto tedesco fluente.` }), profile), null);
    // «native» alone is not a need: «React Native» is a framework, so «inglese apprezzato» passes
    assert.equal(filterRule(job({ location: 'Bologna', title: 'Sviluppatore', description: 'Sviluppo con React Native, inglese apprezzato.' }), skipping(['en'])), null);
    assert.equal(filterRule(job({ location: 'Bologna', description: `${italian} English native speaker required.` }), skipping(['en']))?.kind, 'foreign-language');
    assert.equal(filterRule(job({ location: 'Bologna', description: `${italian} Stack React, English native speaker richiesto.` }), skipping(['en']))?.kind, 'foreign-language');
  });
});

describe('title rules before the AI (#287)', () => {
  const titled = (exclude: Partial<Profile['exclude']>) => ({ ...profile, exclude: { ...profile.exclude, ...exclude } });
  const text = 'Azienda con sede a Bologna. Lavoro in ufficio con gestione della posta.';

  it('leaves out a title that has none of the must-have words, and keeps one that has them', () => {
    const p = titled({ titleMustHave: ['sviluppat*', 'developer'] });
    assert.deepEqual(filterRule(job({ location: 'Bologna', title: 'Segretaria', description: text }), p), { kind: 'title-missing', value: '' });
    assert.equal(filterRule(job({ location: 'Bologna', title: 'Sviluppatore web', description: text }), p), null);
    assert.equal(filterRule(job({ location: 'Bologna', title: 'Frontend Developer', description: text }), p), null);
  });

  it('leaves out a title with an excluded word, but not a description that says it', () => {
    const p = titled({ titleWords: ['senior', 'java*'] });
    assert.deepEqual(filterRule(job({ location: 'Bologna', title: 'Senior Developer', description: text }), p), { kind: 'title-word', value: 'senior' });
    assert.equal(filterRule(job({ location: 'Bologna', title: 'Developer', description: `${text} Senior.` }), p), null);
    assert.equal(filterRule(job({ location: 'Bologna', title: 'Javascript developer', description: text }), p)?.kind, 'title-word');
  });

  it('changes nothing when the lists are empty', () => {
    assert.equal(filterRule(job({ location: 'Bologna', title: 'Segretaria', description: text }), titled({ titleMustHave: [], titleWords: [] })), null);
  });
});

describe('remote postings abroad', () => {
  const remote = (location: string, p: Profile = profile) => filterJob(job({ location }), p);

  it('rejects a remote job in another country for someone in Italy', () => {
    assert.equal(remote("Da remoto · Knoxville, Tennessee, Stati Uniti d'America"), "Da remoto ma all'estero: Stati Uniti");
    assert.equal(remote('Da remoto · London, UK'), "Da remoto ma all'estero: Regno Unito");
    assert.equal(remote('Da remoto · fr'), "Da remoto ma all'estero: Francia");
  });

  it('keeps remote jobs in Italy, without a country, or in a whole region', () => {
    assert.equal(remote('Da remoto · Italy'), null);
    assert.equal(remote('Da remoto'), null);
    assert.equal(remote('Da remoto · Europe (remote)'), null);
    assert.equal(remote('Da remoto · Piazza di Spagna, Roma, Italia'), null);
  });

  it('follows the remote area chosen in the profile', () => {
    const eu = { ...profile, location: { ...profile.location, remoteArea: 'eu' as const } };
    assert.equal(remote('Da remoto · Berlin, Germany', eu), null);
    assert.equal(remote('Da remoto · Austin, Texas, United States', eu), 'Da remoto fuori dalla zona scelta: Stati Uniti');
    const world = { ...profile, location: { ...profile.location, remoteArea: 'world' as const } };
    assert.equal(remote('Da remoto · Bangalore, India', world), null);
  });

  it('does not touch a job in an accepted place that names a foreign street', () => {
    assert.equal(remote('Bologna, Via Francia'), null);
  });

  it('knows the smaller European countries, by name or by code after a comma', () => {
    assert.equal(remote('Da remoto · Tallinn, Harju County, Estonia'), "Da remoto ma all'estero: Estonia");
    assert.equal(remote('Da remoto · Tallinn, EE'), "Da remoto ma all'estero: Estonia");
    assert.equal(remote('Da remoto · Riga, LV'), "Da remoto ma all'estero: Lettonia");
    assert.equal(remote('Da remoto · Bratislava, SK'), "Da remoto ma all'estero: Slovacchia");
    assert.equal(remote('Da remoto · Belgrade, RS'), "Da remoto ma all'estero: Serbia");
    assert.equal(remote('Da remoto · Limassol, CY'), "Da remoto ma all'estero: Cipro");
    assert.equal(remote('Da remoto · Sofia, Bulgaria'), "Da remoto ma all'estero: Bulgaria");
    assert.equal(remote('Da remoto · Vilnius'), "Da remoto ma all'estero: Lituania");
    assert.equal(remote('Da remoto · Ljubljana'), "Da remoto ma all'estero: Slovenia");
    assert.equal(remote('Da remoto · Malta'), "Da remoto ma all'estero: Malta");
    assert.equal(remote('Da remoto · Reykjavik'), "Da remoto ma all'estero: Islanda");
  });

  it('knows big foreign cities written without the country', () => {
    assert.equal(remote('Da remoto · Berlin'), "Da remoto ma all'estero: Germania");
    assert.equal(remote('Da remoto · Barcelona'), "Da remoto ma all'estero: Spagna");
    assert.equal(remote('Da remoto · Amsterdam'), "Da remoto ma all'estero: Paesi Bassi");
    assert.equal(remote('Remote · London'), "Da remoto ma all'estero: Regno Unito");
  });

  it('never reads an Italian province code as a country', () => {
    assert.equal(remote('Da remoto · Bergamo, BG'), null);
    assert.equal(remote('Da remoto · Siena, SI'), null);
    assert.equal(remote('Da remoto · Latina, LT'), null);
    assert.equal(remote('Da remoto · Matera, MT'), null);
    assert.equal(remote('Da remoto · Isernia, IS'), null);
    assert.equal(remote('Da remoto · Cagliari, CA'), null);
    assert.equal(remote('Da remoto · Frosinone, FR'), null);
  });

  it('reads no code or city where the location names an Italian place', () => {
    // A code after the profile's own town, or after a region
    assert.equal(remote('Da remoto · Bologna, EE'), null);
    assert.equal(remote('Da remoto · Emilia-Romagna, LV'), null);
    // A street named after a foreign city is not the city
    assert.equal(remote('Da remoto · Via Londra 5, Modena'), null);
    assert.equal(remote('Da remoto · Viale Berlino, Rimini'), null);
  });
});
