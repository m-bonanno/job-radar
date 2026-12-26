import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

// The database on a scratch folder (DATA_DIR): never the real one
process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-test-'));
const db = await import('../src/db.ts');

const raw = (n: number, extra: Partial<Parameters<typeof db.upsertJob>[0]> = {}) => ({
  source: 'freehire' as const, sourceId: `id-${n}`, title: `Segretario/a ${n}`, company: 'Rossi srl', location: 'Rho (MI)',
  url: `https://example.com/${n}`, ...extra,
});

describe('database', () => {
  it('starts a new database at the latest schema version', () => {
    assert.equal(db.schemaVersion(), db.SCHEMA_VERSION);
  });

  it('stores a place without stray commas, and reads one stored before without them (#238)', () => {
    assert.equal(db.upsertJob(raw(9001, { location: 'Da remoto · ,' })).row.location, 'Da remoto');
    assert.equal(db.upsertJob(raw(9002, { location: ' , ' })).row.location, null);
    assert.equal(db.upsertJob(raw(9003, { location: 'Borgonuovo,' })).row.location, 'Borgonuovo');
    const old = db.upsertJob(raw(9004, { location: 'Borgonuovo' })).row;
    db.db.prepare(`UPDATE jobs SET location = ',' WHERE id = ?`).run(old.id);
    db.createMatch(old.id, 'places', 's', null);
    assert.equal(db.getMatch(old.id, 'places')!.location, null);
  });

  it('keeps branches of a chain in different towns apart, and never merges postings without a company', () => {
    const a = db.upsertJob(raw(1, { title: 'Commesso/a', location: 'Rho (MI)' })).row;
    const b = db.upsertJob(raw(2, { title: 'Commesso/a', location: 'Milano' })).row;
    const c = db.upsertJob(raw(3, { title: 'Commesso/a', location: 'Rho, Lombardia' })).row;
    assert.equal(b.duplicate_of, null);
    assert.equal(c.duplicate_of, a.id);
    const d = db.upsertJob(raw(4, { title: 'Barista', company: undefined })).row;
    const e = db.upsertJob(raw(5, { title: 'Barista', company: undefined })).row;
    assert.equal(d.duplicate_of, null);
    assert.equal(e.duplicate_of, null);
  });

  it('keeps two openings of a staffing agency with one title apart by their texts, and still joins the copies of one', () => {
    const title = 'Impiegato/a amministrativo/a';
    const office = 'Adecco ricerca per studio legale una persona part time: agenda degli avvocati, protocollo, notifiche, fatturazione '
      + 'attiva, archivio e centralino. Orario dalle 9 alle 13, dal lunedì al venerdì, contratto a tempo indeterminato e 14 mensilità.';
    const factory = `Adecco seleziona per azienda metalmeccanica una persona full time. ${'Contabilità fornitori, bolle e fatture passive. '.repeat(9)}`;
    // Jooble's few lines may come from the middle of the text
    const lines = `...${office.slice(20)}`;
    const first = db.upsertJob(raw(370, { source: 'jooble', company: 'Adecco', title, description: lines })).row;
    assert.equal(db.upsertJob(raw(371, { company: 'Adecco Italia S.p.A.', title, description: factory, fullText: true })).row.duplicate_of, null);
    assert.equal(db.getJob(first.id)!.description, lines);
    assert.equal(db.upsertJob(raw(372, { company: 'Adecco Italia S.p.A.', title, description: office, fullText: true })).row.duplicate_of, first.id);
  });

  it("joins the few lines two sites give of an agency's posting: they may be two parts of one text", () => {
    const posting = { company: 'Randstad', title: 'Contabile', location: 'Lodi' };
    const first = db.upsertJob(raw(373, { ...posting, source: 'adzuna', description: 'Randstad cerca per uno studio. '.repeat(16) })).row;
    assert.equal(db.upsertJob(raw(374, { ...posting, source: 'jooble', description: 'esperienza con le scritture di fine anno '.repeat(6) })).row.duplicate_of, first.id);
  });

  it('gives its own card to an opening of an agency that an older release took for a copy, when it is seen again', () => {
    const [office, factory] = ['agenda degli avvocati, protocollo e notifiche', 'bolle, fatture passive e contabilità'].map((what, i) =>
      raw(375 + i, { company: 'Adecco', title: 'Segretario/a', location: 'Lodi', fullText: true, description: `Cerchiamo una persona per ${what}. `.repeat(6) }));
    const first = db.upsertJob(office!).row;
    const second = db.upsertJob(factory!).row;
    const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
    db.db.prepare('UPDATE jobs SET duplicate_of = ?, first_seen_at = ? WHERE id = ?').run(first.id, week, second.id);
    const again = db.upsertJob(factory!).row;
    assert.equal(again.duplicate_of, null);
    assert.ok(again.first_seen_at > week);
  });

  it('puts a snoozed follow-up back in the reminders when its time comes', () => {
    const j = db.upsertJob(raw(200, { title: 'Candidatura', company: 'Verdi' })).row;
    db.createMatch(j.id, 'p', 'q', null);
    db.setUserState(j.id, 'p', 'applied');
    const future = new Date(Date.now() + 86_400_000).toISOString();
    assert.deepEqual(db.followUpsDue('p', future), [j.id]);
    db.markReminded(j.id, 'p');
    assert.deepEqual(db.followUpsDue('p', future), []);
    db.putOffFollowUp(j.id, 'p', -1);
    assert.deepEqual(db.followUpsDue('p', future), [j.id]);
  });

  it('marks a posting that arrives whole', () => {
    assert.equal(db.upsertJob(raw(300, { company: 'Gialli', description: 'Testo intero', fullText: true })).row.full_text, 1);
    assert.equal(db.upsertJob(raw(301, { company: 'Gialli', description: 'Anteprima' })).row.full_text, 0);
  });

  it('keeps the first 20,000 characters of a description without end, 1000 of a line, 30 marks on a letter', () => {
    const long = 'x'.repeat(100_000);
    const j = db.upsertJob(raw(305, { title: long, company: long, location: long, description: long, postedAt: long, salary: long, contract: long })).row;
    assert.equal(j.description, `${'x'.repeat(20_000)}…`);
    assert.deepEqual([j.title, j.company, j.location, j.posted_at, j.salary, j.contract].map((t) => t?.length), Array(6).fill(1000));
    assert.equal(db.upsertJob(raw(306, { title: `Caffe${'\u0301'.repeat(40)}` })).row.title, `Caffe${'\u0301'.repeat(30)}`);
  });

  it('replaces a stored excerpt with the whole text once, and has it scored again', () => {
    const excerpt = 'Ricerchiamo un/a segretario/a per il nostro ufficio. '.repeat(18).trim();
    const j = db.upsertJob(raw(310, { company: 'Neri', description: excerpt })).row;
    db.createMatch(j.id, 'p', 'q', null);
    const generation = () => (db.db.prepare('SELECT generation FROM matches WHERE job_id = ?').get(j.id) as { generation: number }).generation;
    const before = generation();
    // No address in the excerpt: the whole text is read for it
    db.setPostingAddress(j.id, null, null);
    const whole = `${excerpt}\nSede di lavoro: Via Roma 1, Rho.`;
    const up = db.upsertJob(raw(310, { company: 'Neri', description: whole, fullText: true })).row;
    assert.equal(up.full_text, 1);
    assert.equal(up.description, whole);
    assert.equal(db.getWorkplaceRow(j.id, 'p')!.posting_checked_at, null);
    assert.equal(generation(), before + 1);
    // One already found stays, whatever text comes and whatever a slower AI answers
    db.setPostingAddress(j.id, 'Via Roma 1, Rho', { lat: 45.5, lon: 9 });
    db.setFullText(j.id, whole);
    db.keepPostingAddress(j.id, 'Via Lontana 8, Rho');
    db.setPostingAddress(j.id, null, null);
    const { posting_address, posting_checked_at } = db.getWorkplaceRow(j.id, 'p')!;
    assert.deepEqual([posting_address, posting_checked_at !== null, generation()], ['Via Roma 1, Rho', true, before + 2]);
    // Seen again: nothing changes, no second scoring
    db.upsertJob(raw(310, { company: 'Neri', description: whole, fullText: true }));
    assert.equal(generation(), before + 2);
  });

  it("gives a duplicate's whole text to its twin that has only an excerpt, and has the twin scored again", () => {
    const snippet = 'Studio medico cerca un/a segretario/a per accoglienza e agenda. '.repeat(4).trim();
    const whole = `${snippet}\n${'Mansioni: telefono, posta, archivio e fatture. '.repeat(8)}Sede: Via Roma 1, Rho.`;
    const twin = db.upsertJob(raw(330, { source: 'jooble', company: 'Studio Bianchi', title: 'Segretario/a di studio', description: snippet })).row;
    db.createMatch(twin.id, 'p', 'q', null);
    db.db.prepare(`UPDATE matches SET status = 'scored', score = 70 WHERE job_id = ?`).run(twin.id);
    db.db.prepare(`UPDATE jobs SET facts = '{}' WHERE id = ?`).run(twin.id);
    const pasted = db.upsertJob({ ...raw(331, { company: 'Studio Bianchi', title: 'Segretario/a di studio', description: whole }), source: 'manual' });
    assert.equal(pasted.row.duplicate_of, twin.id);
    assert.equal(pasted.twinUpdated, true);
    const after = db.getJob(twin.id)!;
    assert.equal(after.description, whole);
    assert.equal(after.full_text, 1);
    assert.equal(after.facts, null);
    assert.equal((db.db.prepare('SELECT status FROM matches WHERE job_id = ?').get(twin.id) as { status: string }).status, 'pending');
  });

  it("leaves the twin's text alone when it is whole already, or the duplicate's is not much longer", () => {
    const text = 'Negozio in centro cerca un/a addetto/a vendite part-time, anche senza esperienza. '.repeat(5).trim();
    const short = db.upsertJob(raw(340, { source: 'jooble', company: 'Moda Rho', title: 'Addetto/a vendite', description: text })).row;
    const r = db.upsertJob(raw(341, { company: 'Moda Rho', title: 'Addetto/a vendite', description: `${text} Contratto a termine.`, fullText: true }));
    assert.equal(r.row.duplicate_of, short.id);
    assert.equal(r.twinUpdated, false);
    assert.equal(db.getJob(short.id)!.description, text);
    const whole = db.upsertJob(raw(342, { company: 'Bar Sole', title: 'Barista', description: 'Bar cerca barista.', fullText: true })).row;
    const longer = db.upsertJob(raw(343, { company: 'Bar Sole', title: 'Barista', description: text.repeat(2), fullText: true }));
    assert.equal(longer.row.duplicate_of, whole.id);
    assert.equal(longer.twinUpdated, false);
    // A source's excerpt never replaces anything
    const excerpt = db.upsertJob(raw(344, { source: 'jooble', company: 'Bar Luna', title: 'Barista', description: 'Bar cerca barista.' })).row;
    assert.equal(db.upsertJob(raw(345, { source: 'jooble', company: 'Bar Luna', title: 'Barista', description: text })).twinUpdated, false);
    assert.equal(db.getJob(excerpt.id)!.description, 'Bar cerca barista.');
  });

  it('takes the same title and opening text under another name for the same posting, and its whole text for the twin', () => {
    const opening = 'Palestra in centro con sala pesi e corsi cerca un/a addetto/a accoglienza da inserire in reception: '
      + 'primo contatto per soci e iscritti, presentazione dei corsi e degli abbonamenti.';
    const whole = `${opening}\n${'Mansioni: telefono, iscrizioni, cassa e ordine della reception. '.repeat(6)}`;
    const title = 'Addetto/a accoglienza palestra';
    // A job board's snippet first, then the posting on a company page under another name
    const board = db.upsertJob(raw(350, { source: 'jooble', company: 'Bacheca Lavoro', title, description: `...${opening}` })).row;
    const page = db.upsertJob(raw(351, { source: 'linkedin', company: 'Alfa Srl', title: 'Addetto/a Accoglienza Palestra', description: whole,
      fullText: true }));
    assert.equal(page.row.duplicate_of, board.id);
    assert.equal(page.twinUpdated, true);
    assert.equal(db.getJob(board.id)!.description, whole.trim());
    // A third name, or none: the same posting again
    assert.equal(db.upsertJob(raw(352, { company: 'Beta Selezioni', title, description: opening, location: 'Rho, Lombardia' })).row.duplicate_of,
      board.id);
    assert.equal(db.upsertJob(raw(353, { source: 'jooble', company: undefined, title, description: opening })).row.duplicate_of, board.id);
    // Another title with the same text: another posting
    assert.equal(db.upsertJob(raw(354, { company: 'Gamma', title: 'Istruttore/trice', description: opening })).row.duplicate_of, null);
    // The same text for another town (a chain's other branch): another posting, whoever published it
    const pavia = db.upsertJob(raw(355, { company: 'Bacheca Lavoro', title, location: 'Pavia', description: opening })).row;
    assert.equal(pavia.duplicate_of, null);
    assert.equal(db.upsertJob(raw(356, { company: 'Alfa Srl', title, location: 'Pavia (PV)', description: opening })).row.duplicate_of, pavia.id);
  });

  it('takes a copy with the province in the title or another legal form of the company for the same posting', () => {
    const title = 'Addetti/e vendita reparto pescheria - Punto vendita di Rho';
    const first = db.upsertJob(raw(360, { source: 'adzuna', company: 'Market Italia', title, location: 'Rho, Lombardia' })).row;
    assert.equal(db.upsertJob(raw(361, { source: 'jooble', company: 'Market', title: `${title.toUpperCase()} (MI)`, location: 'Rho' })).row.duplicate_of,
      first.id);
  });

  it('splits the queue into ready postings and ones waiting for a source or for the AI', () => {
    const ids = [400, 401, 402, 403].map((n) => db.upsertJob(raw(n, { title: `Coda ${n}`, company: `Coda ${n}` })).row.id);
    for (const id of ids) db.createMatch(id, 'q', 'q', null);
    const set = db.db.prepare(`UPDATE matches SET retry_after = ?, attempts = ? WHERE job_id = ? AND profile_id = 'q'`);
    set.run(new Date(Date.now() + 5 * 60_000).toISOString(), 0, ids[1]!); // source pause, back soon
    set.run(new Date(Date.now() + 3 * 3_600_000).toISOString(), 0, ids[2]!); // source pause, back later
    set.run(new Date(Date.now() + 5 * 60_000).toISOString(), 1, ids[3]!); // the AI failed once
    const before = db.queueSnapshot(15 * 60_000);
    const mine = before.waiting.filter((w) => w.count > 0);
    assert.ok(before.ready >= 1);
    assert.equal(before.soon, 2);
    assert.deepEqual(mine.map((w) => [w.source, w.count]).sort(), [[null, 1], ['freehire', 2]].sort());
  });

  it('counts the evaluated postings among the new ones, like the good ones: a rescore of old postings adds nothing', () => {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const before = db.recap(since, 60, 50);
    const fresh = db.upsertJob(raw(600, { title: 'Nuovo', company: 'Nuovo' })).row;
    const old = db.upsertJob(raw(601, { title: 'Vecchio', company: 'Vecchio' })).row;
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(new Date(Date.now() - 10 * 86_400_000).toISOString(), old.id);
    for (const id of [fresh.id, old.id]) {
      db.createMatch(id, 's', 'q', null);
      db.db.prepare(`UPDATE matches SET status = 'scored', score = 80, scored_at = ? WHERE job_id = ? AND profile_id = 's'`)
        .run(new Date().toISOString(), id);
    }
    const after = db.recap(since, 60, 50);
    assert.equal(after.found - before.found, 1);
    assert.equal(after.evaluated - before.evaluated, 1);
    assert.equal(after.good - before.good, 1);
  });

  it('counts, by source, the postings of the last 7 days that fit, each once', () => {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const before = db.fitsBySource(since, 50, 40);
    const scored = (n: number, source: 'jooble' | 'linkedin', score: number, trust: number, profiles = ['f']) => {
      const job = db.upsertJob(raw(n, { source, title: `Adatto ${n}`, company: `Adatto ${n}` })).row;
      for (const p of profiles) {
        db.createMatch(job.id, p, 'q', null);
        db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, trust = ?, scored_at = ? WHERE job_id = ? AND profile_id = ?`)
          .run(score, trust, new Date().toISOString(), job.id, p);
      }
      return job;
    };
    scored(700, 'jooble', 80, 80, ['f', 'g']); // fits two profiles: still one posting
    scored(701, 'jooble', 50, 40); // right at the thresholds
    scored(702, 'jooble', 49, 90); // not a fit
    scored(703, 'jooble', 90, 39); // looks suspicious
    scored(704, 'linkedin', 70, 70);
    const old = scored(705, 'linkedin', 90, 90);
    db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(new Date(Date.now() - 8 * 86_400_000).toISOString(), old.id);
    const after = db.fitsBySource(since, 50, 40);
    const added = (s: 'jooble' | 'linkedin' | 'freehire') => (after[s] ?? 0) - (before[s] ?? 0);
    assert.deepEqual([added('jooble'), added('linkedin'), added('freehire')], [2, 1, 0]);
  });

  it('lists the companies of the chosen jobs never searched on Brave, one job each', () => {
    const mk = (n: number, key: string, score: number, state = 'new') => {
      const j = db.upsertJob(raw(n, { title: `Azienda ${n}`, company: `Azienda ${n}` })).row;
      db.createMatch(j.id, 'r', 'q', null);
      db.db.prepare('UPDATE jobs SET company_key = ? WHERE id = ?').run(key, j.id);
      db.db.prepare(`UPDATE matches SET status = 'scored', score = ?, user_state = ? WHERE job_id = ? AND profile_id = 'r'`).run(score, state, j.id);
      return j.id;
    };
    const best = mk(500, 'alfa|rho', 80);
    mk(501, 'alfa|rho', 40);
    mk(502, 'beta|rho', 30, 'saved');
    mk(503, 'gamma|rho', 90, 'hidden');
    mk(505, 'epsilon|rho', 90, 'expired');
    mk(504, 'delta|rho', 70);
    db.saveCompanyInfo('delta|rho', { checkedAt: '2026-12-01T00:00:00Z', braveAt: '2026-12-01T00:00:00Z' });
    const keys = (s: 'saved' | 'good' | 'all') => db.companiesToRefresh(s).filter((c) => c.key.endsWith('|rho')).map((c) => c.key);
    assert.deepEqual(keys('good'), ['alfa|rho']);
    assert.deepEqual(keys('saved'), ['beta|rho']);
    assert.deepEqual(keys('all'), ['alfa|rho', 'beta|rho']);
    assert.equal(db.companiesToRefresh('good').find((c) => c.key === 'alfa|rho')?.jobId, best);
  });

  it('finds the newest scored posting without details by its own matches, not by walking every scored one', (t) => {
    const mk = (n: number, status: string) => {
      const j = db.upsertJob(raw(n, { title: `Dettagli ${n}`, company: `Dettagli ${n}` })).row;
      db.createMatch(j.id, 'details', 'q', null);
      db.db.prepare('UPDATE matches SET status = ? WHERE job_id = ?').run(status, j.id);
      db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(`2099-01-01T00:00:0${n % 10}Z`, j.id);
      return j.id;
    };
    mk(610, 'scored');
    const newest = mk(611, 'scored');
    mk(612, 'filtered');
    const prepare = t.mock.method(db.db, 'prepare');
    assert.equal(db.nextJobWithoutFacts(1)?.id, newest);
    const sql = prepare.mock.calls[0]!.arguments[0] as string;
    const plan = (db.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1) as { detail: string }[]).map((r) => r.detail);
    assert.ok(plan.some((step) => /^SEARCH m .*\(job_id=\?\)/.test(step)), plan.join('\n'));
  });

  it('marks a short posting whole without scoring it again (only the formatting changed)', () => {
    const j = db.upsertJob(raw(320, { company: 'Blu', description: 'Cerchiamo un/a barista.' })).row;
    db.createMatch(j.id, 'p', 'q', null);
    const generation = () => (db.db.prepare('SELECT generation FROM matches WHERE job_id = ?').get(j.id) as { generation: number }).generation;
    const before = generation();
    const up = db.upsertJob(raw(320, { company: 'Blu', description: 'Cerchiamo un/a barista.\n', fullText: true })).row;
    assert.equal(up.full_text, 1);
    assert.equal(up.description, 'Cerchiamo un/a barista.');
    assert.equal(generation(), before);
  });
});

describe('database copies', () => {
  const dir = resolve(process.env.DATA_DIR!, 'backups');
  const day = 86_400_000;
  /** An old copy, dated `daysAgo` days back */
  const put = (name: string, daysAgo: number, content = 'a copy') => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, name), content);
    const t = new Date(Date.now() - daysAgo * day);
    utimesSync(resolve(dir, name), t, t);
  };
  const list = (pattern: RegExp) => readdirSync(dir).filter((f) => pattern.test(f)).sort();

  it('keeps the three newest copies made before an upgrade, by date: v0.9 is older than v0.10', () => {
    put('job-radar-before-v0.8.0.db', 9);
    put('job-radar-v0.9.0-before-v0.10.0.db', 8);
    put('job-radar-v0.10.0-before-v0.11.0.db', 7);
    put('job-radar-before-schema-5.db', 6);
    db.backupDb('job-radar-v0.11.0-before-v0.12.0.db');
    assert.deepEqual(list(/before-/), [
      'job-radar-before-schema-5.db', 'job-radar-v0.10.0-before-v0.11.0.db', 'job-radar-v0.11.0-before-v0.12.0.db',
    ]);
  });

  it('keeps a week of daily copies, and says when the newest was made and how many there are', () => {
    for (let n = 1; n <= 8; n++) put(`job-radar-2026-01-0${n}.db`, 20 - n);
    // The empty ones a full disk left (up to 0.71.2) don't take the place of the sound ones
    for (let n = 1; n <= 7; n++) put(`job-radar-2026-01-1${n}.db`, 9 - n, '');
    assert.ok(db.dailyBackup('2026-02-01'));
    assert.equal(db.dailyBackup('2026-02-01'), undefined);
    assert.deepEqual(list(/^job-radar-\d/), [
      'job-radar-2026-01-03.db', 'job-radar-2026-01-04.db', 'job-radar-2026-01-05.db', 'job-radar-2026-01-06.db',
      'job-radar-2026-01-07.db', 'job-radar-2026-01-08.db', 'job-radar-2026-02-01.db',
    ]);
    const info = db.backupInfo();
    assert.equal(info.count, 10);
    assert.ok(Date.now() - Date.parse(info.lastAt!) < 60_000);
    assert.equal(info.error, null);
  });

  it('remembers why a daily copy failed until one works again', { skip: process.getuid?.() === 0 }, () => {
    chmodSync(dir, 0o500);
    try {
      assert.throws(() => db.dailyBackup('2026-02-02'));
    } finally {
      chmodSync(dir, 0o700);
    }
    assert.ok(db.backupInfo().error);
    assert.ok(db.dailyBackup('2026-02-02'));
    assert.equal(db.backupInfo().error, null);
  });
});
