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

  it('always lists saved jobs and applications, however many newer ones there are', () => {
    const saved = db.upsertJob(raw(100, { title: 'Vecchio salvato', company: 'Bianchi' })).row;
    db.createMatch(saved.id, 'p', 'q', null);
    db.setUserState(saved.id, 'p', 'saved');
    for (let i = 101; i < 111; i++) {
      const j = db.upsertJob(raw(i, { title: `Nuovo ${i}`, company: `Azienda ${i}` })).row;
      db.createMatch(j.id, 'p', 'q', null);
    }
    const list = db.listMatches('p', 5);
    assert.equal(list.length, 5);
    assert.ok(list.some((m) => m.jobId === saved.id));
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
});
