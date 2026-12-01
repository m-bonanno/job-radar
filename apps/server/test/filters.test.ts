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
