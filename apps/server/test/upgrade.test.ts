import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

// Updates: the database of an old release in a scratch folder, then the current code starts on it. Version 1
// (Job Radar 0.20.0) is the fixture; older releases (before 0.17.0, user_version 0) are built below.
const scratch = () => mkdtempSync(resolve(tmpdir(), 'job-radar-upgrade-'));
const dir = scratch();
process.env.DATA_DIR = dir;
const dbPath = resolve(dir, 'job-radar.db');
const fixture = readFileSync(new URL('./fixtures/db-v1.sql', import.meta.url), 'utf8');
const old = new DatabaseSync(dbPath);
old.exec(fixture);
// Rows the one-time updates of steps 6, 7, 9 and 11 are for: a company without company_norm, a job without part_time, an
// application marked before the follow-up existed, a role label from before the "/a" forms, jobs the filters
// discarded with the reason as text only, a job of yesterday with a text long enough for its text_key, copies of a
// posting stored before their key was the same (the province in the title, the company's legal form)
const daysAgoIso = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
old.exec(`
  INSERT INTO jobs (id, source, source_id, title, company, location, url, dedup_key, first_seen_at)
  VALUES ('adzuna:v11-1', 'adzuna', 'v11-1', 'Commesso/a reparto pescheria - Punto vendita di Rho', 'Market Italia', 'Rho, Lombardia',
          'https://example.com/v11-1', 'commesso a reparto pescheria punto vendita di rho|market italia|rho', '${daysAgoIso(2)}'),
         ('jooble:v11-2', 'jooble', 'v11-2', 'COMMESSO/A REPARTO PESCHERIA - Punto Vendita di RHO (MI)', 'Market', 'Rho',
          'https://example.com/v11-2', 'commesso a reparto pescheria punto vendita di rho mi|market|rho', '${daysAgoIso(1)}'),
         ('jooble:v11-3', 'jooble', 'v11-3', 'COMMESSO/A REPARTO PESCHERIA - Punto Vendita di RHO (MI)', 'Market S.p.A.', 'Rho (MI)',
          'https://example.com/v11-3', 'commesso a reparto pescheria punto vendita di rho mi|market s p a|rho', '${daysAgoIso(1)}');
  INSERT INTO matches (job_id, profile_id, query, status, score, user_state, created_at)
  VALUES ('adzuna:v11-1', 'example', 'commesso', 'scored', 60, 'new', '${daysAgoIso(2)}'),
         ('jooble:v11-2', 'example', 'commesso', 'scored', 55, 'new', '${daysAgoIso(1)}'),
         ('jooble:v11-3', 'example', 'commesso', 'scored', 58, 'saved', '${daysAgoIso(1)}');

  INSERT INTO jobs (id, source, source_id, title, company, location, description, url, dedup_key, first_seen_at)
  VALUES ('freehire:v1-5', 'freehire', 'v1-5', 'Impiegato/a', 'Viola srl', 'Rho (MI)',
          'Studio in centro cerca un/a impiegato/a per accoglienza, telefono, agenda degli appuntamenti, archivio delle pratiche e prima nota, con contratto a tempo determinato, orario part-time dal lunedì al venerdì.',
          'https://example.com/v1-5', 'impiegato a|viola|rho', '${new Date(Date.now() - 86_400_000).toISOString()}');
  INSERT INTO jobs (id, source, source_id, title, company, location, url, contract, dedup_key, first_seen_at)
  VALUES ('freehire:v1-2', 'freehire', 'v1-2', 'Addetta accoglienza', 'Bianchi & Figli', 'Rho (MI)',
          'https://freehire.me/api/v1/go/v1-2?src=web', 'Part-time 20 ore', 'addetta accoglienza|bianchi figli|rho',
          '2026-01-12T08:00:00.000Z');
  INSERT INTO matches (job_id, profile_id, query, status, score, roles, user_state, created_at)
  VALUES ('freehire:v1-2', 'example', 'accoglienza', 'scored', 76, '["Addetta accoglienza"]', 'applied', '2026-01-12T08:05:00.000Z');
  INSERT INTO jobs (id, source, source_id, title, company, location, url, dedup_key, first_seen_at)
  VALUES ('freehire:v1-3', 'freehire', 'v1-3', 'Venditore/trice', 'Verdi spa', 'Rho (MI)', 'https://example.com/v1-3',
          'venditore trice|verdi|rho', '2026-01-13T08:00:00.000Z'),
         ('freehire:v1-4', 'freehire', 'v1-4', 'Segretario/a', 'Neri srl', 'Pavia', 'https://example.com/v1-4',
          'segretario a|neri|pavia', '2026-01-13T08:00:00.000Z');
  INSERT INTO matches (job_id, profile_id, query, status, filter_reason, created_at)
  VALUES ('freehire:v1-3', 'example', 'segretario', 'filtered', 'Escluso: contiene "Provvigion"', '2026-01-13T08:05:00.000Z'),
         ('freehire:v1-4', 'example', 'segretario', 'filtered', 'Fuori zona: Pavia', '2026-01-13T08:05:00.000Z');
`);
// Step 23: a staffing agency the AI read as the employer, looked up and scored as one; its own recruiter's job; a shop;
// a bar with a word of the agencies' list in its name
const signed = JSON.stringify({ employer: 'Orizzonti ApL', intermediary: false });
const insertJob = old.prepare(`INSERT INTO jobs (id, source, source_id, title, company, location, url, dedup_key, first_seen_at, facts, company_key)
  VALUES (?, 'freehire', ?, ?, ?, 'Rho (MI)', ?, ?, '2026-01-14T08:00:00.000Z', ?, ?)`);
const insertMatch = old.prepare(`INSERT INTO matches (job_id, profile_id, query, status, score, trust, user_state, created_at)
  VALUES (?, 'example', 'q', 'scored', 70, 85, 'new', '2026-01-14T08:05:00.000Z')`);
for (const [id, title, company, facts, key] of [
  ['freehire:v23-1', 'Magazziniere/a', 'Orizzonti ApL S.r.l.', signed, 'orizzonti apl s r l|rho'],
  ['freehire:v23-2', 'Recruiter', 'Orizzonti ApL S.r.l.', signed, 'orizzonti apl s r l|rho'],
  ['freehire:v23-3', 'Commesso/a', 'Bar Centrale', JSON.stringify({ employer: null, intermediary: false }), 'bar centrale|rho'],
  ['freehire:v23-4', 'Barista', 'Bar Tempi Moderni', JSON.stringify({ employer: 'Bar Tempi Moderni', intermediary: false }), 'bar tempi moderni|rho'],
] as const) {
  insertJob.run(id, id, title, company, `https://example.com/${id}`, `${title}|${company}|rho`, facts, key);
  insertMatch.run(id);
}
old.close();

const db = await import('../src/db.ts');
const { VERSION } = await import('../src/config.ts');
const copies = (d = dir) => readdirSync(resolve(d, 'backups'));
const userVersion = (d: DatabaseSync) => (d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

/** Every table's columns and every index, in a comparable form */
function schemaOf(d: DatabaseSync): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const objects = d.prepare(`SELECT type, name, tbl_name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name`).all() as {
    type: string; name: string; tbl_name: string;
  }[];
  for (const o of objects) {
    if (o.type === 'index') {
      (out[`index ${o.tbl_name}`] ??= []).push(o.name);
      continue;
    }
    const cols = d.prepare(`PRAGMA table_info(${o.name})`).all() as { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }[];
    out[o.name] = cols.map((c) => `${c.name} ${c.type} notnull=${c.notnull} default=${c.dflt_value} pk=${c.pk}`).sort();
  }
  return out;
}
/** The schema a brand-new database gets */
const freshSchema = () => {
  const fresh = db.openDatabase(resolve(scratch(), 'job-radar.db'));
  const s = schemaOf(fresh);
  fresh.close();
  return s;
};

describe('updating an old database', () => {
  it('brings a version-1 database to the latest schema, keeping its jobs and applications', () => {
    assert.equal(db.schemaVersion(), db.SCHEMA_VERSION);
    const match = db.getMatch('freehire:v1-1', 'example');
    assert.equal(match?.score, 82);
    assert.equal(match?.userState, 'applied');
    assert.equal(match?.application?.notes, 'Richiamare lunedì');
    // Migration 4 ran on the old rows
    assert.match(db.getJob('freehire:v1-1')?.url ?? '', /src=api/);
    assert.equal(db.getSetting('appVersion'), VERSION);
  });

  it('runs the one-time updates on the old rows (step 6)', () => {
    const job = db.db.prepare(`SELECT company_norm, part_time FROM jobs WHERE id = 'freehire:v1-2'`).get() as { company_norm: string; part_time: number };
    assert.equal(job.company_norm, 'bianchi figli');
    assert.equal(job.part_time, 1);
    assert.equal((db.db.prepare(`SELECT part_time FROM jobs WHERE id = 'freehire:v1-1'`).get() as { part_time: number }).part_time, 0);
    const match = db.getMatch('freehire:v1-2', 'example');
    assert.deepEqual(match?.roles, ['Addetto/a accoglienza']);
    assert.equal(match?.application?.at, '2026-01-12T08:05:00.000Z');
    assert.equal(match?.application?.remindedAt, '2026-01-12T08:05:00.000Z');
  });

  it('stores the filters\' old reasons as a rule and a value (step 7), so the excluded words are still counted', () => {
    const kinds = db.db.prepare(`SELECT job_id, filter_kind, filter_value FROM matches WHERE status = 'filtered' ORDER BY job_id`).all();
    assert.deepEqual(kinds.map((r) => ({ ...r })), [
      { job_id: 'freehire:v1-3', filter_kind: 'keyword', filter_value: 'Provvigion' },
      { job_id: 'freehire:v1-4', filter_kind: 'out-of-area', filter_value: 'Pavia' },
    ]);
    assert.deepEqual(db.exclusionCounts('example'), { provvigion: 1 });
    assert.equal(db.getMatch('freehire:v1-4', 'example')?.filterReason, 'Fuori zona: Pavia');
  });

  it('gives the matches scored before an unset «Azienda non indicata» (step 8)', () => {
    assert.equal(db.getMatch('freehire:v1-1', 'example')?.anonymous, false);
  });

  it('gives the jobs stored before their text key (step 9), so a copy under another name is found', () => {
    const key = (id: string) => (db.db.prepare('SELECT text_key FROM jobs WHERE id = ?').get(id) as { text_key: string | null }).text_key;
    assert.match(key('freehire:v1-5') ?? '', /^impiegato a\|rho\|studio in centro cerca /);
    // Too short to tell
    assert.equal(key('freehire:v1-3'), null);
    const copy = db.upsertJob({
      source: 'jooble', sourceId: 'v9-1', title: 'Impiegato/a', company: 'Bacheca Lavoro', location: 'Rho',
      description: '...Studio in centro cerca un/a impiegato/a per accoglienza, telefono, agenda degli appuntamenti, archivio delle pratiche '
        + 'e prima nota, con contratto a tempo determinato, orario part-time dal lunedì al venerdì.',
      url: 'https://example.com/v9-1',
    });
    assert.equal(copy.row.duplicate_of, 'freehire:v1-5');
  });

  it('merges copies of a posting stored with the province or the company written another way (step 11), unless one was used', () => {
    const job = (id: string) => db.db.prepare('SELECT dedup_key, duplicate_of FROM jobs WHERE id = ?').get(id) as { dedup_key: string; duplicate_of: string | null };
    const key = 'commesso a reparto pescheria punto vendita di rho|market|rho';
    assert.deepEqual({ ...job('adzuna:v11-1') }, { dedup_key: key, duplicate_of: null });
    // Never looked at: a duplicate now, its match gone (the first copy's stays)
    assert.deepEqual({ ...job('jooble:v11-2') }, { dedup_key: key, duplicate_of: 'adzuna:v11-1' });
    assert.equal(db.getMatch('jooble:v11-2', 'example'), undefined);
    assert.equal(db.getMatch('adzuna:v11-1', 'example')?.score, 60);
    // Saved: left as it was
    assert.deepEqual({ ...job('jooble:v11-3') }, { dedup_key: key, duplicate_of: null });
    assert.equal(db.getMatch('jooble:v11-3', 'example')?.userState, 'saved');
  });

  it('drops the lookups of a staffing agency read as the employer, keeping its scores (step 23)', () => {
    const job = (id: string) => db.db.prepare('SELECT company_key, branch_key FROM jobs WHERE id = ?').get(id) as { company_key: string | null };
    const status = (id: string) => (db.db.prepare('SELECT status, generation FROM matches WHERE job_id = ?').get(id) as { status: string; generation: number });
    assert.deepEqual({ ...job('freehire:v23-1') }, { company_key: null, branch_key: null });
    const card = db.getMatch('freehire:v23-1', 'example');
    assert.deepEqual([card?.employer, card?.publisher, card?.score], [null, 'Orizzonti ApL S.r.l.', 70]);
    // The agency's own recruiter, a shop, a bar named like an agency: left as they were
    for (const id of ['freehire:v23-2', 'freehire:v23-3', 'freehire:v23-4']) assert.notEqual(job(id).company_key, null, id);
    for (const id of ['freehire:v23-1', 'freehire:v23-2', 'freehire:v23-3', 'freehire:v23-4']) {
      assert.deepEqual({ ...status(id) }, { status: 'scored', generation: 0 }, id);
    }
    assert.equal(db.getMatch('freehire:v23-2', 'example')?.employer, 'Orizzonti ApL S.r.l.');
    assert.equal(db.getMatch('freehire:v23-4', 'example')?.employer, 'Bar Tempi Moderni');
  });

  it('moves what stood in the middle of a province to its chief town (step 33)', () => {
    const path = resolve(scratch(), 'job-radar.db');
    const before = db.openDatabase(path);
    before.exec('PRAGMA user_version = 32');
    const middle = { lat: 45.7795805, lon: 10.425873 };
    const brescia = { lat: 45.54, lon: 10.22 };
    const [abruzzo, aquila] = [{ lat: 42.1368853, lon: 13.610341 }, { lat: 42.349, lon: 13.398 }];
    /** The point stored, and the one it becomes (none: it stays; null: looked up again) */
    const places: Record<string, [{ lat: number; lon: number }, ({ lat: number; lon: number } | null)?]> = {
      'brescia': [middle, brescia], 'brescia lombardia italia': [middle, brescia], 'l aquila abruzzo': [abruzzo, aquila],
      'brescia bs': [{ lat: 45.5398022, lon: 10.2200214 }], 'bresciano': [middle], 'provincia di brescia': [middle],
      'trapani provincia di trapani': [{ lat: 45.0733179, lon: 7.6418497 }, null], 'avezzano provincia dell aquila': [abruzzo, null],
      'provincia di firenze toscana': [{ lat: 45.7538, lon: 11.7434 }, null], 'casto provincia di brescia': [{ lat: 45.7, lon: 10.32 }],
      'provincia di modena emilia romagna': [{ lat: 44.54, lon: 10.94 }],
    };
    for (const [key, [{ lat, lon }]] of Object.entries(places)) {
      before.prepare(`INSERT INTO geo_places (key, found, lat, lon, checked_at) VALUES (?, 1, ?, ?, '2026-12-20')`).run(key, lat, lon);
    }
    const homes = {
      town: { address: 'brescia', ...middle, found: 'Brescia, Lombardia', precision: 'area' },
      quoted: { address: "L'Aquila", ...abruzzo, found: "L'Aquila, Abruzzo", precision: 'area' },
      // In a village there, and a point the person placed there
      street: { address: 'via Roma 3, Casto', ...middle, found: '3, Via Roma, Casto, Brescia, Lombardia, 25070', precision: 'house' },
      pinned: { address: 'Brescia', ...middle, found: 'Brescia, Lombardia', pinned: true },
      right: { address: 'Brescia (BS)', lat: 45.5398022, lon: 10.2200214, found: 'Brescia, Lombardia, 25121-25136', precision: 'area' },
    };
    for (const [id, home] of Object.entries({ ...homes, none: undefined })) {
      before.prepare(`INSERT INTO profiles (id, data, created_at, updated_at) VALUES (?, ?, '', '')`).run(id, JSON.stringify({ id, name: 'Prova', home }));
    }
    // A profile the app can't read, which it skips: it must not stop the start
    before.exec(`INSERT INTO profiles (id, data, created_at, updated_at) VALUES ('damaged', '{"home":', '', '')`);
    for (const key of ['v3|brescia|25', 'v3|brescia lombardia|10', 'v3|firenze provincia di firenze|25', 'v3|provincia di roma|10', 'v3|milano|25']) {
      before.prepare(`INSERT INTO area_places (key, data, checked_at) VALUES (?, '{}', '2026-12-20')`).run(key);
    }
    for (const [key, location] of Object.entries({
      'bar prova|brescia': 'Brescia', 'bar prova|milano': 'Milano', 'branch|bar prova|centro|brescia': 'Brescia', 'bar prova|casto': 'Casto, Provincia di Brescia',
      'bar prova|avezzano': "Avezzano, Provincia dell'Aquila", 'bar prova|omegna': 'Omegna, Provincia del Verbano-Cusio-Ossola',
      'bar prova|messina': 'Provincia di Messina, Sicilia',
    })) {
      before.prepare(`INSERT INTO companies (key, found, checked_at, lookup_v, site_checked) VALUES (?, 0, '2026-12-20', 5, '["Via Roma 3"]')`).run(key);
      before.prepare(`INSERT INTO jobs (id, source, source_id, title, location, url, dedup_key, first_seen_at, company_key) VALUES (?1, 'adzuna', ?1, 'Barista', ?2, '', ?1, '2026-12-20', ?1)`)
        .run(key, location);
    }
    before.close();

    const upgraded = db.openDatabase(path);
    const rows = (sql: string) => upgraded.prepare(sql).all().map((r) => ({ ...r }));
    assert.deepEqual(rows('SELECT key, lat, lon FROM geo_places ORDER BY key'),
      Object.entries(places).filter(([, [, is]]) => is !== null).map(([key, [was, is]]) => ({ key, ...(is ?? was) })).sort((a, b) => (a.key < b.key ? -1 : 1)));
    const stored = rows(`SELECT data FROM profiles WHERE id != 'damaged'`).map((r) => JSON.parse(String(r.data)) as { id: string; name: string; home?: object });
    assert.deepEqual(Object.fromEntries(stored.map((p) => [p.id, p.home])), {
      ...homes, town: { ...homes.town, ...brescia }, quoted: { ...homes.quoted, ...aquila }, none: undefined,
    });
    assert.ok(stored.every((p) => p.name === 'Prova'));
    // Looked for around the wrong point: again
    assert.deepEqual(rows('SELECT key FROM area_places'), [{ key: 'v3|milano|25' }]);
    assert.deepEqual(rows('SELECT key FROM companies WHERE lookup_v = 0 AND site_checked IS NULL ORDER BY key').map((r) => r.key),
      ['bar prova|avezzano', 'bar prova|brescia', 'bar prova|messina', 'bar prova|omegna', 'branch|bar prova|centro|brescia']);
    assert.deepEqual(rows(`SELECT key FROM companies WHERE lookup_v = 5 AND site_checked = '["Via Roma 3"]' ORDER BY key`).map((r) => r.key),
      ['bar prova|casto', 'bar prova|milano']);
    upgraded.close();
  });

  it('ends with the same schema a new database gets', () => {
    assert.deepEqual(schemaOf(db.db), freshSchema());
  });

  it('moves the profile file of the old release into the database under a random id, with its matches, ratings and marks', async () => {
    const { importProfileFiles } = await import('../src/profileImport.ts');
    const profiles = await import('../src/profiles.ts');
    const { buttonRef, refFits } = await import('../src/refs.ts');
    // The example profile as an older release kept it, its id made from the name, with a CV uploaded from the UI
    const privateDir = process.env.PRIVATE_DIR!;
    const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as object;
    mkdirSync(resolve(privateDir, 'profiles'), { recursive: true });
    mkdirSync(resolve(privateDir, 'cv', 'example'), { recursive: true });
    writeFileSync(resolve(privateDir, 'cv', 'example', 'cv.txt'), 'Esperienza: segreteria e accoglienza in uno studio medico');
    const file = JSON.stringify({ ...example, id: 'example', cvFiles: ['cv/example/cv.txt'] });
    writeFileSync(resolve(privateDir, 'profiles', 'example.json'), file);
    db.setSetting('notifyEnabledAt:example', '2026-01-10T08:00:00.000Z');
    db.db.prepare(`INSERT INTO ratings (profile_id, job_id, stars, rated_at, title) VALUES ('example', 'freehire:v1-1', 5, ?, 'Segretario/a')`)
      .run('2026-01-11T08:00:00.000Z');
    db.db.prepare(`INSERT INTO taste (profile_id, summary) VALUES ('example', '{}')`).run();
    const oldCheck = createHash('sha1').update('freehire:v1-1|example').digest('hex').slice(0, 6);

    assert.equal(await importProfileFiles(new Date('2026-12-03T10:00:00Z')), 1);
    const [profile, ...others] = profiles.listProfiles();
    assert.equal(others.length, 0);
    assert.match(profile!.id, /^[0-9a-f]{12}$/);
    assert.deepEqual(profile!.cvFiles, [`cv/${profile!.id}/cv.txt`]);
    // Everything that had the old id has the new one
    assert.equal(db.getMatch('freehire:v1-1', profile!.id)?.application?.notes, 'Richiamare lunedì');
    assert.equal(db.getMatch('freehire:v1-1', 'example'), undefined);
    assert.equal(db.getSetting(`notifyEnabledAt:${profile!.id}`), '2026-01-10T08:00:00.000Z');
    assert.equal(db.getSetting('notifyEnabledAt:example'), undefined);
    const owners = (table: string) => db.db.prepare(`SELECT DISTINCT profile_id AS id FROM ${table}`).all().map((r) => r.id);
    for (const table of ['matches', 'ratings', 'taste']) assert.deepEqual(owners(table), [profile!.id], table);
    // The CV's text was read and kept, from its new folder
    assert.match(db.cvTextOf(profile!.id, profile!.cvFiles[0]!) ?? '', /segreteria/);
    assert.match(await profiles.cvText(profile!), /studio medico/);
    // A Telegram button sent before still works; a new one carries the new id
    assert.ok(refFits(oldCheck, { jobId: 'freehire:v1-1', profileId: profile!.id }));
    assert.ok(!refFits('000000', { jobId: 'freehire:v1-1', profileId: profile!.id }));
    assert.ok(refFits(buttonRef('freehire:v1-1', profile!.id)!.split(':')[1]!, { jobId: 'freehire:v1-1', profileId: profile!.id }));
    // The file and the old CV folder wait in private/.imported; nothing is left in private/profiles
    const moved = resolve(privateDir, '.imported', 'profiles-2026-12-03T10-00-00-000Z');
    assert.equal(readFileSync(resolve(moved, 'profiles', 'example.json'), 'utf8'), file);
    assert.ok(existsSync(resolve(moved, 'cv', 'example', 'cv.txt')));
    assert.deepEqual(readdirSync(resolve(privateDir, 'profiles')), []);
    assert.deepEqual(readdirSync(resolve(privateDir, 'cv')), [profile!.id]);

    // Once only: the next start finds nothing; a file found again (the app stopped before moving it) is only moved
    assert.equal(await importProfileFiles(), 0);
    writeFileSync(resolve(privateDir, 'profiles', 'example.json'), file);
    assert.equal(await importProfileFiles(), 0);
    assert.equal(profiles.listProfiles().length, 1);
    assert.deepEqual(readdirSync(resolve(privateDir, 'profiles')), []);
  });

  it('sends the alerts of a profile put back after it was deleted', async () => {
    const { importProfileFiles } = await import('../src/profileImport.ts');
    const { markAlerts } = await import('../src/bot.ts');
    const { deleteProfile, listProfiles } = await import('../src/profiles.ts');
    const named = (name: string) => listProfiles().find((p) => p.name === name)!;
    const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as { notify: object };
    const files = resolve(process.env.PRIVATE_DIR!, 'profiles');
    for (const [name, telegram] of [['back-on', true], ['back-off', false]] as const) {
      writeFileSync(resolve(files, `${name}.json`), JSON.stringify({ ...example, id: name, name, notify: { ...example.notify, telegram } }));
    }
    await importProfileFiles();
    for (const name of ['back-on', 'back-off']) {
      const gone = named(name);
      // As the guide says (docs/install.md): its file goes back in private/profiles, then a restart
      const kept = deleteProfile(gone);
      db.deleteProfileData(gone.id);
      writeFileSync(resolve(files, `${gone.id}.json`), readFileSync(resolve(kept, 'profiles', `${gone.id}.json`)));
    }
    assert.equal(await importProfileFiles(), 2);
    const since = (name: string) => db.getSetting(`notifyEnabledAt:${named(name).id}`);
    markAlerts(); // at each start: one put back with an older release is in the database without it
    assert.ok(Date.parse(since('back-on') ?? '') > Date.now() - 60_000);
    assert.equal(since('back-off'), undefined);
    db.setSetting(`notifyEnabledAt:${named('back-on').id}`, '2026-01-10T08:00:00.000Z');
    markAlerts();
    assert.equal(since('back-on'), '2026-01-10T08:00:00.000Z', 'the day they began stays');
    for (const name of ['back-on', 'back-off']) deleteProfile(named(name));
  });

  it('moves the home of such a file too, from the middle of its province to the town, and nothing of the others', async () => {
    const { importProfileFiles } = await import('../src/profileImport.ts');
    const { listProfiles } = await import('../src/profiles.ts');
    const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as object;
    const middle = { lat: 45.7795805, lon: 10.425873 };
    const homes = {
      town: { address: 'Brescia', ...middle, found: 'Brescia, Lombardia' },
      street: { address: 'Via Roma 3, Casto', ...middle, found: '3, Via Roma, Casto, Brescia, Lombardia, 25070' },
    };
    for (const [id, home] of Object.entries(homes)) {
      writeFileSync(resolve(process.env.PRIVATE_DIR!, 'profiles', `${id}.json`), JSON.stringify({ ...example, id, name: id, home }));
    }
    // Here before it: a home written «Provincia di Brescia», and an employer already looked up
    db.db.prepare(`INSERT INTO profiles (id, data, created_at, updated_at) VALUES ('other', ?, '', '')`).run(JSON.stringify({ home: { ...homes.town, address: 'Provincia di Brescia' } }));
    db.db.exec(`INSERT INTO companies (key, found, checked_at, lookup_v) VALUES ('bar prova|brescia', 0, '2026-12-25', 5)`);
    const others = () => db.db.prepare(`SELECT data FROM profiles WHERE id = 'other' UNION ALL SELECT lookup_v FROM companies WHERE key = 'bar prova|brescia'`).all();
    const before = others();
    assert.equal(await importProfileFiles(), 2);
    assert.deepEqual(others(), before);
    assert.deepEqual(Object.fromEntries(listProfiles().filter((p) => p.name in homes).map((p) => [p.name, p.home])), {
      ...homes, town: { ...homes.town, lat: 45.54, lon: 10.22 },
    });
  });

  it('copies it first, untouched, named after the version that left it', () => {
    const copy = copies().find((f) => f.startsWith('job-radar-v0.20.0-before-'));
    assert.ok(copy, `no copy before the upgrade in ${copies().join(', ')}`);
    const saved = new DatabaseSync(resolve(dir, 'backups', copy), { readOnly: true });
    assert.equal(userVersion(saved), 1);
    assert.equal((saved.prepare(`SELECT url FROM jobs WHERE id = 'freehire:v1-1'`).get() as { url: string }).url, 'https://freehire.me/api/v1/go/v1-1?src=web');
    saved.close();
  });

  it('runs each step once: the next start changes nothing and copies nothing', () => {
    // A row the one-time updates would fix, written after they ran: it stays as it is
    db.db.prepare(`UPDATE jobs SET part_time = NULL WHERE id = 'freehire:v1-1'`).run();
    const before = copies();
    db.db.close();
    const again = db.openDatabase(dbPath);
    assert.equal(userVersion(again), db.SCHEMA_VERSION);
    assert.equal((again.prepare(`SELECT part_time FROM jobs WHERE id = 'freehire:v1-1'`).get() as { part_time: number | null }).part_time, null);
    assert.deepEqual(copies(), before);
    again.close();
  });

  it('copies a database whose schema changes under the same version name too (a development build)', () => {
    const same = scratch();
    const path = resolve(same, 'job-radar.db');
    const d = new DatabaseSync(path);
    d.exec(fixture.replace(`VALUES ('appVersion', '0.20.0')`, `VALUES ('appVersion', '${VERSION}')`));
    d.close();
    const again = db.openDatabase(path);
    assert.equal(userVersion(again), db.SCHEMA_VERSION);
    assert.deepEqual(copies(same), [`job-radar-before-schema-${db.SCHEMA_VERSION}.db`]);
    again.close();
  });

  it('brings a database from before numbered migrations (user_version 0, the first tables only) to the latest schema', () => {
    const older = scratch();
    const path = resolve(older, 'job-radar.db');
    const d = new DatabaseSync(path);
    // The tables of the first releases, without the columns added later; no company_info nor area_places yet
    d.exec(`
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT NOT NULL, company TEXT, location TEXT,
        description TEXT, url TEXT NOT NULL, posted_at TEXT, salary TEXT, contract TEXT, dedup_key TEXT NOT NULL,
        duplicate_of TEXT, first_seen_at TEXT NOT NULL
      );
      CREATE INDEX jobs_dedup ON jobs (dedup_key);
      CREATE TABLE matches (
        job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE, profile_id TEXT NOT NULL, query TEXT, status TEXT NOT NULL,
        filter_reason TEXT, score INTEGER, track TEXT, reasons TEXT, red_flags TEXT, error TEXT, scored_at TEXT,
        user_state TEXT NOT NULL DEFAULT 'new', notified_at TEXT, created_at TEXT NOT NULL, PRIMARY KEY (job_id, profile_id)
      );
      CREATE INDEX matches_status ON matches (status);
      CREATE TABLE source_status (source TEXT PRIMARY KEY, last_run_at TEXT, last_ok_at TEXT, last_error TEXT, last_found INTEGER, last_new INTEGER);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE companies (key TEXT PRIMARY KEY, found INTEGER NOT NULL, osm_name TEXT, osm_type TEXT, address TEXT, checked_at TEXT NOT NULL);
      CREATE TABLE geo_places (key TEXT PRIMARY KEY, found INTEGER NOT NULL, lat REAL, lon REAL, checked_at TEXT NOT NULL);
      INSERT INTO jobs (id, source, source_id, title, company, location, url, dedup_key, first_seen_at)
      VALUES ('jooble:1', 'jooble', '1', 'Segretario/a part time', 'Rossi srl', 'Rho', 'https://example.com/1', 'segretario a part time|rossi|rho',
              '2025-10-01T08:00:00.000Z');
      INSERT INTO matches (job_id, profile_id, query, status, score, user_state, created_at)
      VALUES ('jooble:1', 'example', 'segretario', 'scored', 80, 'saved', '2025-10-01T08:05:00.000Z');
      INSERT INTO settings (key, value) VALUES ('appVersion', '0.16.0');
    `);
    d.close();
    const upgraded = db.openDatabase(path);
    assert.equal(userVersion(upgraded), db.SCHEMA_VERSION);
    assert.deepEqual(schemaOf(upgraded), freshSchema());
    const job = upgraded.prepare(`SELECT company_norm, part_time FROM jobs WHERE id = 'jooble:1'`).get() as { company_norm: string; part_time: number };
    assert.deepEqual({ ...job }, { company_norm: 'rossi srl', part_time: 1 });
    const match = upgraded.prepare(`SELECT user_state, generation, attempts FROM matches WHERE job_id = 'jooble:1'`).get() as Record<string, unknown>;
    assert.deepEqual({ ...match }, { user_state: 'saved', generation: 0, attempts: 0 });
    upgraded.close();
    // Copied before anything changed
    const copy = copies(older).find((f) => f.startsWith('job-radar-v0.16.0-before-'));
    assert.ok(copy, copies(older).join(', '));
    const saved = new DatabaseSync(resolve(older, 'backups', copy), { readOnly: true });
    assert.equal(userVersion(saved), 0);
    assert.equal((saved.prepare('PRAGMA table_info(jobs)').all() as unknown[]).length, 14);
    saved.close();
  });
});
