import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asRemote, freehireCities, freehireRemoteGeo, freehireToRaw, type FreehireJob } from '../src/sources/freehire-map.ts';
import type { Profile } from '../../../shared/types.ts';

const job = (j: Partial<FreehireJob>): FreehireJob => ({
  public_slug: 'segretario-a-di-direzione-abc123', source: 'teamtailor', url: '',
  apply_url: 'https://freehire.me/api/v1/go/segretario-a-di-direzione-abc123?src=web',
  title: ' Segretario/a di direzione ', company: 'Atlas', location: '\n   Milano, IT  ',
  description: '<p>Ricerchiamo un/a <b>segretario/a</b>.</p><p>Sede: Milano</p>',
  posted_at: '2026-11-16T09:00:00Z', enrichment: { employment_type: 'part_time' }, ...j,
});

describe('freehireToRaw', () => {
  it('maps a career-page posting', () => {
    const r = freehireToRaw(job({}));
    assert.equal(r?.source, 'freehire');
    assert.equal(r?.sourceId, 'segretario-a-di-direzione-abc123');
    assert.equal(r?.title, 'Segretario/a di direzione');
    assert.equal(r?.location, 'Milano, IT');
    assert.equal(r?.contract, 'Part-time');
    assert.equal(r?.url, 'https://freehire.me/api/v1/go/segretario-a-di-direzione-abc123?src=web');
    assert.match(r!.description!, /^Ricerchiamo un\/a segretario\/a\.\nSede: Milano$/);
  });

  it('drops postings freehire took from LinkedIn, and ones without a link', () => {
    assert.equal(freehireToRaw(job({ source: 'linkedin' })), undefined);
    assert.equal(freehireToRaw(job({ url: '', apply_url: '' })), undefined);
  });
});

describe('freehireCities', () => {
  it('searches the profile town and accepted places, without repeats', () => {
    const profile = { location: { searchWhere: 'Milano', allowedPlaces: ['milano', 'Rho', ' Sesto San Giovanni '] } } as Profile;
    assert.deepEqual(freehireCities(profile), ['Milano', 'Rho', 'Sesto San Giovanni']);
  });
});

describe('remote searches', () => {
  it('maps the remote area to freehire geography', () => {
    assert.deepEqual(freehireRemoteGeo('it'), [['countries', 'it']]);
    assert.deepEqual(freehireRemoteGeo('americas'), [['regions', 'north_america'], ['regions', 'latam']]);
    assert.deepEqual(freehireRemoteGeo('world'), []);
  });
  it('marks remote postings so the filters read them as remote', () => {
    assert.equal(asRemote(freehireToRaw(job({}))!).location, 'Da remoto · Milano, IT');
    assert.equal(asRemote(freehireToRaw(job({ location: '' }))!).location, 'Da remoto');
  });
});
