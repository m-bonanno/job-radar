import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterJob } from '../src/filters.ts';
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

describe('filterJob', () => {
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
});
