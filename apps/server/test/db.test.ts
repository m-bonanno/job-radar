import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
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

  it('puts a snoozed follow-up back in the reminders when its time comes', () => {
    const j = db.upsertJob(raw(200, { title: 'Candidatura', company: 'Verdi' })).row;
    db.createMatch(j.id, 'p', 'q', null);
    db.setUserState(j.id, 'p', 'applied');
    const future = new Date(Date.now() + 86_400_000).toISOString();
    assert.deepEqual(db.followUpsDue('p', future), [j.id]);
    db.markReminded(j.id, 'p');
    assert.deepEqual(db.followUpsDue('p', future), []);
    db.snoozeReminder(j.id, 'p', -1);
    assert.deepEqual(db.followUpsDue('p', future), [j.id]);
  });

  it('marks a posting that arrives whole', () => {
    assert.equal(db.upsertJob(raw(300, { company: 'Gialli', description: 'Testo intero', fullText: true })).row.full_text, 1);
    assert.equal(db.upsertJob(raw(301, { company: 'Gialli', description: 'Anteprima' })).row.full_text, 0);
  });

  it('replaces a stored excerpt with the whole text once, and has it scored again', () => {
    const excerpt = 'Ricerchiamo un/a segretario/a per il nostro ufficio. '.repeat(18).trim();
    const j = db.upsertJob(raw(310, { company: 'Neri', description: excerpt })).row;
    db.createMatch(j.id, 'p', 'q', null);
    const generation = () => (db.db.prepare('SELECT generation FROM matches WHERE job_id = ?').get(j.id) as { generation: number }).generation;
    const before = generation();
    const whole = `${excerpt}\nSede di lavoro: Via Roma 1, Rho.`;
    const up = db.upsertJob(raw(310, { company: 'Neri', description: whole, fullText: true })).row;
    assert.equal(up.full_text, 1);
    assert.equal(up.description, whole);
    assert.equal(generation(), before + 1);
    // Seen again: nothing changes, no second scoring
    db.upsertJob(raw(310, { company: 'Neri', description: whole, fullText: true }));
    assert.equal(generation(), before + 1);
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
    mk(504, 'delta|rho', 70);
    db.saveCompanyInfo('delta|rho', { checkedAt: '2026-12-01T00:00:00Z', braveAt: '2026-12-01T00:00:00Z' });
    const keys = (s: 'saved' | 'good' | 'all') => db.companiesToRefresh(s).filter((c) => c.key.endsWith('|rho')).map((c) => c.key);
    assert.deepEqual(keys('good'), ['alfa|rho']);
    assert.deepEqual(keys('saved'), ['beta|rho']);
    assert.deepEqual(keys('all'), ['alfa|rho', 'beta|rho']);
    assert.equal(db.companiesToRefresh('good').find((c) => c.key === 'alfa|rho')?.jobId, best);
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
