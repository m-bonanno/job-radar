import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { CV_MAX_BYTES, maxBirthYear, PROFILE_LIMITS } from '../../../shared/rules.ts';
import { addCv, createProfile, moveTown, validateProfile } from '../src/profiles.ts';
import type { Profile } from '../../../shared/types.ts';
import { filterJob } from '../src/filters.ts';

const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as Record<string, unknown>;

describe('validateProfile', () => {
  it('accepts the example profile', () => {
    const p = validateProfile(example, 'example');
    assert.notEqual(typeof p, 'string', String(p));
  });

  it('keeps only the languages a posting can be told apart in, in their own order, and no rule for none (#260)', () => {
    const langs = (languages: unknown) => {
      const p = validateProfile({ ...example, exclude: { keywords: [], languages } }, 'x');
      assert.notEqual(typeof p, 'string', String(p));
      return (p as Profile).exclude;
    };
    assert.deepEqual(langs(['es', 'de', 'xx', 'it', 'de']), { keywords: [], languages: ['de', 'es'] });
    assert.deepEqual(langs([]), { keywords: [] });
    assert.deepEqual(langs(['it']), { keywords: [] });
    assert.deepEqual(langs('de'), { keywords: [] });
  });

  it('rejects bad ids, missing tracks and CV paths outside private/', () => {
    assert.match(String(validateProfile(example, '../evil')), /id del profilo/);
    assert.match(String(validateProfile({ ...example, tracks: [] }, 'x')), /tracks/);
    assert.match(String(validateProfile({ ...example, cvFiles: ['../../etc/passwd'] }, 'x')), /cvFiles/);
  });

  it('upgrades the old commute (one usual day) and fills the weekend with the weekday hours', () => {
    const p = validateProfile({
      ...example,
      commute: { day: 'saturday', fullTime: { start: '08:00', end: '16:00' }, partTime: { start: '08:00', end: '12:00' } },
    }, 'x');
    assert.ok(typeof p !== 'string');
    assert.equal(p.commute?.day, 'weekday-school');
    assert.deepEqual(p.commute?.weekend.fullTime, { start: '08:00', end: '16:00' });
  });

  it('keeps a known remote area only', () => {
    const ok = validateProfile({ ...example, location: { ...(example.location as object), remoteArea: 'eu' } }, 'x');
    const bad = validateProfile({ ...example, location: { ...(example.location as object), remoteArea: 'mars' } }, 'x');
    assert.ok(typeof ok !== 'string' && typeof bad !== 'string');
    assert.equal(ok.location.remoteArea, 'eu');
    assert.equal(bad.location.remoteArea, undefined);
  });

  it('keeps known travel modes only', () => {
    const p = validateProfile({ ...example, travel: { modes: ['car', 'bus', 'car', 'jetpack'], remoteOnly: false } }, 'x');
    assert.ok(typeof p !== 'string');
    assert.deepEqual(p.travel, { modes: ['car', 'bus'] });
  });

  it('keeps the «Turni e weekend» switch, as a yes or a no only', () => {
    const on = validateProfile({ ...example, shiftsOk: true }, 'x');
    assert.ok(typeof on !== 'string');
    assert.equal(on.shiftsOk, true);
    assert.match(String(validateProfile({ ...example, shiftsOk: 'sì' }, 'x')), /shiftsOk/);
  });

  it('rejects shifts that end before they start', () => {
    const bad = validateProfile({ ...example, commute: { fullTime: { start: '18:00', end: '09:00' } } }, 'x');
    assert.match(String(bad), /uscita/);
  });
});

// ---- the limits: each one is accepted and one more is refused (the numbers come from PROFILE_LIMITS) ----

const L = PROFILE_LIMITS;
const loc = example.location as Record<string, unknown>;
const firstTrack = (example.tracks as Record<string, unknown>[])[0];
const withTrack = (patch: Record<string, unknown>) => ({ ...example, tracks: [{ ...firstTrack, ...patch }] });
const withLoc = (patch: Record<string, unknown>) => ({ ...example, location: { ...loc, ...patch } });
const withNotify = (patch: Record<string, unknown>) => ({ ...example, notify: { ...(example.notify as object), ...patch } });
const quote = (s: string) => s.replace(/[.[\]]/g, '\\$&');
const accepts = (body: unknown) => {
  const p = validateProfile(body, 'x');
  assert.notEqual(typeof p, 'string', String(p));
};
const refuses = (body: unknown, why: RegExp) => assert.match(String(validateProfile(body, 'x')), why);
/** n different short words ("w0", "w1", …), valid as ids too */
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`);

describe('validateProfile limits', () => {
  const texts: [string, number, (s: string) => unknown][] = [
    ['name', L.name, (s) => ({ ...example, name: s })],
    ['location.label', L.areaLabel, (s) => withLoc({ label: s })],
    ['location.searchWhere', L.town, (s) => withLoc({ searchWhere: s })],
    ['languages', L.languages, (s) => ({ ...example, languages: s })],
    ['notes', L.notes, (s) => ({ ...example, notes: s })],
    ['home.address', L.homeAddress, (s) => ({ ...example, home: { address: s } })],
    ['tracks[1].id', L.trackId, (s) => withTrack({ id: s })],
    ['tracks[1].label', L.trackLabel, (s) => withTrack({ label: s })],
    ['cvFiles[1]', L.cvPath, (s) => ({ ...example, cvFiles: [s] })],
  ];
  for (const [field, max, build] of texts) {
    it(`${field}: up to ${max} characters`, () => {
      accepts(build('x'.repeat(max)));
      refuses(build('x'.repeat(max + 1)), new RegExp(`${quote(field)}: troppo lungo \\(max ${max} caratteri\\)`));
    });
  }

  const lists: [string, { items: number; length: number }, (list: string[]) => unknown][] = [
    ['tracks[1].queries', L.queries, (list) => withTrack({ queries: list })],
    ['location.allowedPlaces', L.places, (list) => withLoc({ allowedPlaces: list })],
    ['location.blockedPlaces', L.places, (list) => withLoc({ blockedPlaces: list })],
    ['location.vaguePlaces', L.vaguePlaces, (list) => withLoc({ vaguePlaces: list })],
    ['exclude.keywords', L.excludeWords, (list) => ({ ...example, exclude: { keywords: list } })],
    ['exclude.titleMustHave', L.excludeWords, (list) => ({ ...example, exclude: { keywords: [], titleMustHave: list } })],
    ['exclude.titleWords', L.excludeWords, (list) => ({ ...example, exclude: { keywords: [], titleWords: list } })],
    ['hours', L.hours, (list) => ({ ...example, hours: list })],
  ];
  for (const [field, limit, build] of lists) {
    it(`${field}: up to ${limit.items} entries of ${limit.length} characters`, () => {
      accepts(build(words(limit.items)));
      refuses(build(words(limit.items + 1)), new RegExp(`${quote(field)}: troppi elementi \\(max ${limit.items}\\)`));
      accepts(build(['x'.repeat(limit.length)]));
      refuses(build(['x'.repeat(limit.length + 1)]), new RegExp(`${quote(field)}\\[1\\]: troppo lungo \\(max ${limit.length} `));
    });
  }

  const ranges: [string, { min: number; max: number }, (n: number) => unknown][] = [
    ['location.radiusKm', L.radiusKm, (n) => withLoc({ radiusKm: n })],
    ['tracks[1].priority', L.priority, (n) => withTrack({ priority: n })],
    ['birthYear', { min: L.birthYear.min, max: maxBirthYear() }, (n) => ({ ...example, birthYear: n })],
    ['minNetMonthly', L.minNetMonthly, (n) => ({ ...example, minNetMonthly: n })],
    ['travel.busPass', L.busPass, (n) => ({ ...example, travel: { modes: ['bus'], busPass: n } })],
    ['travel.carCents', L.carCents, (n) => ({ ...example, travel: { modes: ['car'], carCents: n } })],
    ['notify.minScore', L.minScore, (n) => withNotify({ minScore: n })],
    ['notify.digestHour', L.digestHour, (n) => withNotify({ digestHour: n })],
    ['notify.followUpDays', L.followUpDays, (n) => withNotify({ followUpDays: n })],
  ];
  for (const [field, { min, max }, build] of ranges) {
    it(`${field}: from ${min} to ${max}`, () => {
      accepts(build(min));
      accepts(build(max));
      const why = new RegExp(`${quote(field)}: deve essere un numero intero da ${min} a ${max}`);
      refuses(build(min - 1), why);
      refuses(build(max + 1), why);
    });
  }

  it(`tracks: from 1 to ${L.tracks}; CV files: up to ${L.cvFiles}`, () => {
    const tracks = (n: number) => words(n).map((id) => ({ ...firstTrack, id }));
    accepts({ ...example, tracks: tracks(L.tracks) });
    refuses({ ...example, tracks: tracks(L.tracks + 1) }, new RegExp(`tracks: da 1 a ${L.tracks} `));
    const cvs = (n: number) => words(n).map((w) => `cv/${w}.pdf`);
    accepts({ ...example, cvFiles: cvs(L.cvFiles) });
    refuses({ ...example, cvFiles: cvs(L.cvFiles + 1) }, new RegExp(`cvFiles: troppi elementi \\(max ${L.cvFiles}\\)`));
  });

  it("a new profile's town fits as its first zone and as its area label", () => {
    assert.ok(L.town <= L.places.length && L.town <= L.areaLabel);
  });
});

describe('createProfile and addCv limits', () => {
  const body = (name: string, town: string) => ({ name, town, queries: ['segretario'] });

  it('takes a name and a town at their limits and refuses one more character', () => {
    const p = createProfile(body('A'.repeat(L.name), 'T'.repeat(L.town)));
    assert.notEqual(typeof p, 'string', String(p));
    assert.match(String(createProfile(body('A'.repeat(L.name + 1), 'Rho'))), new RegExp(`massimo ${L.name} caratteri`));
    assert.match(String(createProfile(body('Alex', 'T'.repeat(L.town + 1)))), new RegExp(`massimo ${L.town} caratteri`));
  });

  it('looks for the town alone, however its province is written, also in a profile saved before', () => {
    for (const town of ['Rho', 'Rho (MI)', 'Rho(MI)', 'Rho, MI', 'Rho, Milano', 'Rho (Milano)', 'Rho MI', 'Rho mi', 'Rho - MI', 'Rho – MI', 'Rho/MI']) {
      const p = createProfile(body('Alex', town));
      assert.ok(typeof p !== 'string', String(p));
      assert.deepEqual([p.location.label, p.location.searchWhere, p.location.allowedPlaces], ['Rho', 'Rho', ['Rho']], town);
      for (const location of ['Rho', 'Rho, Lombardia', 'Rho, Provincia di Milano']) assert.equal(filterJob({ title: 'Segretario/a', location }, p), null, town);
    }
    const saved = (location: Partial<Profile['location']>) => {
      const p = validateProfile({ ...example, location: { ...(example.location as object), ...location } }, 'x');
      assert.ok(typeof p !== 'string', String(p));
      return p;
    };
    const old = saved({ label: 'Rho (MI) e dintorni', searchWhere: 'Rho (MI)', allowedPlaces: ['Rho', 'Rho (MI)'], blockedPlaces: ['Milano (MI)'] });
    assert.deepEqual([old.location.label, old.location.searchWhere, old.location.allowedPlaces], ['Rho e dintorni', 'Rho', ['Rho']]);
    // Not the excluded ones: «Milano» alone would leave out more than was asked
    for (const location of ['Rho, Milano', 'Rho (MI)']) assert.equal(filterJob({ title: 'Segretario/a', location, description: 'A venti minuti da Milano' }, old), null, location);
    assert.equal(filterJob({ title: 'Segretario/a', location: 'Milano (MI)' }, old)?.kind, 'blocked-place');
    // A district in brackets stays: the town alone would accept all of it
    const whole = ['Arena Po', 'ARENA PO', 'Provincia di BG', 'Provincia BG', 'Prov. BG', 'Municipio VI', 'Roma VI', 'Milano (Niguarda)', 'Barcellona ES', 'Ro'];
    assert.deepEqual(saved({ allowedPlaces: [...whole, 'Prato PO', 'Thiene VI', 'Roma RM'] }).location.allowedPlaces, [...whole, 'Prato', 'Thiene', 'Roma']);
  });

  it(`keeps the first ${L.queries.items} searches of a new profile`, () => {
    const p = createProfile({ name: 'Alex', town: 'Rho', queries: words(L.queries.items + 5) });
    assert.ok(typeof p !== 'string', String(p));
    assert.equal(p.tracks[0].queries.length, L.queries.items);
  });

  it(`takes a CV of ${L.cvMb} MB and up to ${L.cvFiles} CVs, not more`, () => {
    const profile = createProfile(body('Alex', 'Rho'));
    assert.ok(typeof profile !== 'string', String(profile));
    const pdf = (bytes: number) => Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(bytes - 5)]).toString('base64');
    const added = addCv(profile, { fileName: 'cv.pdf', data: pdf(CV_MAX_BYTES) });
    assert.ok(typeof added !== 'string', String(added));
    assert.match(String(addCv(profile, { fileName: 'cv.pdf', data: pdf(CV_MAX_BYTES + 1) })), new RegExp(`supera ${L.cvMb} MB`));
    const full = { ...profile, cvFiles: words(L.cvFiles).map((w) => `cv/${w}.pdf`) };
    assert.match(String(addCv(full, { fileName: 'cv.pdf', data: pdf(100) })), new RegExp(`Al massimo ${L.cvFiles} CV`));
  });
});

describe('a new search town (Profilo → Dove, #248)', () => {
  type Area = Parameters<typeof moveTown>[0];
  const area = (p: Partial<Area> = {}): Area =>
    ({ label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho', 'Pero'], allowRemote: false, ...p });

  it('becomes an accepted zone, the old town and the others staying, and the area name the AI reads follows', () => {
    const after = area({ searchWhere: 'Lainate', blockedPlaces: ['lainate', 'Lainate (MI)', 'Arese'] });
    moveTown(area(), after);
    assert.deepEqual(after.allowedPlaces, ['Rho', 'Pero', 'Lainate']);
    assert.deepEqual(after.blockedPlaces, ['Arese']);
    assert.equal(after.label, 'Lainate');
  });

  it('renames the town inside a longer area name, and replaces one without it', () => {
    const around = area({ label: 'Rho e dintorni', searchWhere: 'Lainate' });
    moveTown(area({ label: 'Rho e dintorni' }), around);
    assert.equal(around.label, 'Lainate e dintorni');
    const other = area({ label: 'Nord-ovest', searchWhere: 'Lainate' });
    moveTown(area({ label: 'Nord-ovest' }), other);
    assert.equal(other.label, 'Lainate');
  });

  it('renames the old town only as a whole word, whatever its case, accents counting as letters', () => {
    const renamed = (label: string, from: string, to: string) => {
      const after = area({ label, searchWhere: to });
      moveTown(area({ label, searchWhere: from }), after);
      return after.label;
    };
    assert.equal(renamed('Zona rhodense', 'Rho', 'Lainate'), 'Lainate');
    assert.equal(renamed('zona di rho', 'Rho', 'Lainate'), 'zona di Lainate');
    assert.equal(renamed('Rho-Pero', 'Rho', 'Lainate'), 'Lainate-Pero');
    assert.equal(renamed('Forlì e dintorni', 'Forlì', 'Cesena'), 'Cesena e dintorni');
    assert.equal(renamed('Forlìvese', 'Forl', 'Cesena'), 'Cesena');
    assert.equal(renamed('Rho $ dintorni', 'Rho', 'A$&B'), 'A$&B $ dintorni');
  });

  it('takes the old town\'s place when the zones are full, and changes nothing for the same town', () => {
    const full = words(L.places.items).map((w) => `Paese ${w}`);
    const after = area({ searchWhere: 'Lainate', allowedPlaces: ['Rho', ...full.slice(1)] });
    moveTown(area(), after);
    assert.equal(after.allowedPlaces.length, L.places.items);
    assert.equal(after.allowedPlaces[0], 'Lainate');
    const same = area({ searchWhere: ' rho ', label: 'Casa mia' });
    moveTown(area(), same);
    assert.deepEqual(same.allowedPlaces, ['Rho', 'Pero']);
    assert.equal(same.label, 'Casa mia');
  });
});
