import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALBO_AGENCIES, ALBO_DATE } from '../../../shared/agencies.ts';
import { agencyKey } from '../../../shared/rules.ts';
import type { JobFacts } from '../../../shared/types.ts';
import { alboNames, snapshotKeys, snapshotSource, type AlboEntry } from '../src/albo.ts';
import { createMatch, db, saveFacts, upsertJob } from '../src/db.ts';
import { requeueAuthorized } from '../src/pipeline.ts';
import type { Profile } from '../src/types.ts';

// The snapshot of the ministry's Albo informatico (`npm run albo:update`) and what it changes. Invented names, except
// where the committed snapshot is read; nothing is fetched.

const entry = (name: string, e: Partial<AlboEntry> = {}): AlboEntry => ({ name, state: 'In corso di validità', section: '04', person: false, ...e });

describe('the names an Albo entry goes by', () => {
  it('drops what is in brackets and keeps the name before « - » and the short name it declares', () => {
    assert.deepEqual(alboNames('ESEMPIO LAVORO SRL (DAL 15/01/2024)'), ['ESEMPIO LAVORO SRL', 'ESEMPIO LAVORO SRL']);
    assert.deepEqual(alboNames('COMUNE DI ESEMPIO - INFORMAGIOVANI').map(agencyKey), ['comune di esempio informagiovani', 'comune di esempio']);
    assert.deepEqual(
      alboNames('PROVA AGENZIA PER IL LAVORO S.P.A. IN FORMA ABBREVIATA PROVA S.P.A.').map(agencyKey), ['prova', 'prova', 'prova'],
    );
    assert.deepEqual(alboNames('RISORSE PROVA - S.P.A. AGENZIA PER IL LAVORO').map(agencyKey), ['risorse prova', 'risorse prova']);
  });
});

describe('the snapshot', () => {
  it('keeps the valid registrations of businesses and bodies, each name once, sorted', () => {
    const keys = snapshotKeys([
      entry('ZETA SELEZIONE S.R.L.'),
      entry('Zeta Selezione Srl', { section: '01' }),
      entry('ALFA RICERCHE SPA'),
      entry('BETA LAVORO SRL', { state: 'Revocata' }),
      // A person registered under their own name: not in the repository
      entry('MARIO ESEMPIO', { person: true }),
      // Too short to tell an agency from another business
      entry('UP S.P.A.'),
    ]);
    assert.deepEqual(keys, ['alfa ricerche', 'zeta selezione']);
  });
  it('leaves out the names holding a word of a local profile (the safety check would refuse the file)', () => {
    const entries = [entry('ESEMPIO LAVORO SRL'), entry('ISTITUTO SAN PROVAZIO'), entry('ALFA RICERCHE SPA')];
    assert.deepEqual(snapshotKeys(entries, ['Provazio']), ['alfa ricerche', 'esempio lavoro']);
  });
  it('is a module with its date and the names', async () => {
    const source = snapshotSource(['alfa ricerche', "l'esempio"], '2026-12-03');
    assert.match(source, /export const ALBO_DATE = '2026-12-03';/);
    assert.match(source, /\n {2}"alfa ricerche",\n {2}"l'esempio",\n\];/);
  });
  it('the committed one is dated, sorted and made of keys', () => {
    assert.match(ALBO_DATE, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(ALBO_AGENCIES.length > 1000);
    assert.deepEqual([...ALBO_AGENCIES].sort(), ALBO_AGENCIES);
    for (const key of ALBO_AGENCIES) assert.equal(agencyKey(key), key, key);
  });
});

describe('postings judged «Azienda non indicata» before their publisher was known as authorized', () => {
  const profile = { id: 'p' } as Profile;
  const scoredAnonymous = (id: string, company: string) => {
    const { row } = upsertJob({
      source: 'freehire', sourceId: id, title: 'Impiegato/a amministrativo/a', company, location: 'Rho (MI)',
      description: 'Per azienda cliente cerchiamo una persona per la contabilità. '.repeat(6), url: `https://example.com/${id}`,
    });
    // Published for a client it doesn't name
    saveFacts(row.id, { intermediary: true, employer: null } as unknown as JobFacts, 1);
    createMatch(row.id, 'p', 'impiegato', null);
    db.prepare(`UPDATE matches SET status = 'scored', score = 70, trust = 60, anonymous = 1 WHERE job_id = ?`).run(row.id);
    return row.id;
  };
  const status = (jobId: string) => (db.prepare('SELECT status FROM matches WHERE job_id = ?').get(jobId) as { status: string }).status;

  it('are scored again at startup when the publisher is in the Albo; the others stay', () => {
    // In the committed snapshot, not in the hand-written list of agencies
    const authorized = scoredAnonymous('albo-1', 'Chebellavoro S.r.l.');
    const unknown = scoredAnonymous('albo-2', 'Selezioni Rapide Ltd');
    assert.equal(requeueAuthorized(profile), 1);
    assert.equal(status(authorized), 'pending');
    assert.equal(status(unknown), 'scored');
    // Already queued: the next start leaves it alone
    assert.equal(requeueAuthorized(profile), 0);
  });
});
