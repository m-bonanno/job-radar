import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALBO_AGENCIES, ALBO_DATE } from '../../../shared/agencies.ts';
import { agencyKey, HARVEST_POSTINGS } from '../../../shared/rules.ts';
import type { JobFacts } from '../../../shared/types.ts';
import { alboNames, snapshotKeys, snapshotSource, type AlboEntry } from '../src/albo.ts';
import { createMatch, db, saveFacts, upsertJob } from '../src/db.ts';
import { requeueUnnamed } from '../src/pipeline.ts';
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

describe('postings judged before the rules about unnamed employers changed for them', () => {
  const profile = { id: 'p' } as Profile;
  const text = 'Per azienda cliente cerchiamo una persona per la contabilità. ';
  /** A posting published for a client it doesn't name, scored: «Azienda non indicata» (anonymous) by default */
  const scored = (id: string, company: string, o: { source?: 'freehire' | 'jooble' | 'adzuna'; description?: string; anonymous?: number; trust?: number } = {}) => {
    const { row } = upsertJob({
      source: o.source ?? 'freehire', sourceId: id, title: `Impiegato/a amministrativo/a ${id}`, company, location: 'Rho (MI)',
      description: o.description ?? text.repeat(6), url: `https://example.com/${id}`,
    });
    saveFacts(row.id, { intermediary: true, employer: null } as unknown as JobFacts, 1);
    createMatch(row.id, 'p', 'impiegato', null);
    db.prepare(`UPDATE matches SET status = 'scored', score = 70, trust = ?, anonymous = ? WHERE job_id = ?`)
      .run(o.trust ?? 60, o.anonymous ?? 1, row.id);
    return row.id;
  };
  const status = (jobId: string) => (db.prepare('SELECT status FROM matches WHERE job_id = ?').get(jobId) as { status: string }).status;
  /** Scored again as the rules now say (the trust and the flag they give) */
  const judged = (jobId: string, trust: number, anonymous: number) =>
    db.prepare(`UPDATE matches SET status = 'scored', trust = ?, anonymous = ? WHERE job_id = ?`).run(trust, anonymous, jobId);
  /** `n` more postings by a publisher, not matched to the profile: they only count */
  const postings = (company: string, n: number) => {
    for (let i = 0; i < n; i++) {
      upsertJob({ source: 'freehire', sourceId: `${company}-${i}`, title: `Addetto/a ${i}`, company, location: 'Rho (MI)', url: `https://example.com/${company}/${i}` });
    }
  };

  it('scores again the ones whose publisher is in the Albo now; the others stay', () => {
    // In the committed snapshot, not in the hand-written list of agencies
    const authorized = scored('albo-1', 'Chebellavoro S.r.l.');
    const unknown = scored('albo-2', 'Selezioni Rapide Ltd');
    assert.equal(requeueUnnamed(profile), 1);
    assert.equal(status(authorized), 'pending');
    assert.equal(status(unknown), 'scored');
    // Already queued: the next start leaves it alone
    assert.equal(requeueUnnamed(profile), 0);
    judged(authorized, 80, 0);
  });

  it('scores again «Azienda non indicata» on what is known now to be an excerpt (Adzuna\'s 500 characters), once', () => {
    const cut = scored('adzuna-1', 'Ricerche Lampo', { source: 'adzuna', description: `${text.repeat(8).slice(0, 499)}…` });
    assert.equal(requeueUnnamed(profile), 1);
    assert.equal(status(cut), 'pending');
    // Judged as an excerpt: capped, not «Azienda non indicata»
    judged(cut, 69, 0);
    assert.equal(requeueUnnamed(profile), 0);
  });

  it('scores again the postings of a publisher collecting CVs that aren\'t «Sospetto» yet, its excerpts too once its whole postings hide the employer', () => {
    // Judged when it had few postings: a whole one «Azienda non indicata», an excerpt only capped
    const whole = scored('harvest-1', 'Selezioni Ovunque');
    const excerpt = scored('harvest-2', 'Selezioni Ovunque', { source: 'jooble', description: text.repeat(4), anonymous: 0, trust: 69 });
    // Another publisher with only excerpts: nothing says its whole postings hide the employer
    const onlyCut = scored('harvest-3', 'Annunci Veloci', { source: 'jooble', description: text.repeat(4), anonymous: 0, trust: 69 });
    assert.equal(requeueUnnamed(profile), 0);
    postings('Selezioni Ovunque', HARVEST_POSTINGS);
    postings('Annunci Veloci', HARVEST_POSTINGS);
    assert.equal(requeueUnnamed(profile), 2);
    assert.equal(status(whole), 'pending');
    assert.equal(status(excerpt), 'pending');
    assert.equal(status(onlyCut), 'scored');
    // «Sospetto» now: left alone at the next start
    judged(whole, 35, 1);
    judged(excerpt, 35, 1);
    assert.equal(requeueUnnamed(profile), 0);
  });
});
