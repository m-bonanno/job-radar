import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  asRemote, freehireCities, freehireClosedAt, freehireDay, freehireLink, freehireRemoteGeo, freehireToRaw, type FreehireJob,
} from '../src/sources/freehire-map.ts';
import { baseParams } from '../src/sources/freehire.ts';
import { freehireCompanyPagesOnly, updateSettings } from '../src/settings.ts';
import { filterJob } from '../src/filters.ts';
import { link } from '../src/messages.ts';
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
    // freehire counts the click as coming from an API user, not from its own site
    assert.equal(r?.url, 'https://freehire.me/api/v1/go/segretario-a-di-direzione-abc123?src=api');
    assert.match(r!.description!, /^Ricerchiamo un\/a segretario\/a\.\nSede: Milano$/);
    assert.equal(r?.fullText, true);
  });

  it("keeps where freehire took the posting from, when it names it plainly", () => {
    assert.equal(freehireToRaw(job({}))?.via, 'teamtailor');
    assert.equal(freehireToRaw(job({ source: 'WhatJobs-IT ' }))?.via, 'whatjobs-it');
    assert.equal(freehireToRaw(job({ source: undefined }))?.via, undefined);
    assert.equal(freehireToRaw(job({ source: '<b>x</b>' }))?.via, undefined);
  });

  it('keeps the plain text of the agent search as it is', () => {
    const text = 'Cerchiamo un/a impiegato/a.\n\n\n\nRequisiti:\n- diploma <3 anni di esperienza>  \n- Excel';
    const r = freehireToRaw(job({ description: text }));
    assert.equal(r?.description, 'Cerchiamo un/a impiegato/a.\n\nRequisiti:\n- diploma <3 anni di esperienza>\n- Excel');
    assert.equal(freehireToRaw(job({ description: '' }))?.fullText, false);
  });

  it("keeps LinkedIn's postings, drops Indeed's and Adzuna's; without a redirect it links the posting on freehire", () => {
    assert.equal(freehireToRaw(job({ source: 'linkedin' }))?.via, 'linkedin');
    assert.equal(freehireToRaw(job({ source: 'Indeed' })), undefined);
    assert.equal(freehireToRaw(job({ source: 'adzuna' })), undefined);
    assert.ok(freehireToRaw(job({ source: 'eures' })));
    assert.equal(freehireToRaw(job({ url: '', apply_url: '' }))?.url, 'https://freehire.me/jobs/segretario-a-di-direzione-abc123');
  });
});

describe("the Italian names of a posting's place (#334)", () => {
  const placeOf = (location: string, countries: string[] | undefined = ['it']) => freehireToRaw(job({ source: 'linkedin', location, countries }))!.location;

  it('turns the English names of cities and regions into the Italian ones, the whole name only', () => {
    assert.equal(placeOf('Milan, Lombardy, Italy'), 'Milano, Lombardia, Italia');
    assert.equal(placeOf('Greater Milan Metropolitan Area'), 'Milano');
    assert.equal(placeOf('ROME, Latium , Italy'), 'Roma, Lazio, Italia');
    assert.equal(placeOf('Greater Bergamo Metropolitan Area'), 'Bergamo');
    assert.equal(placeOf('San Rome, Lombardy, Italy'), 'San Rome, Lombardia, Italia');
  });

  it('leaves a place outside Italy, or in a country freehire does not say, as it is', () => {
    assert.equal(placeOf('Naples, Florida, United States', ['us']), 'Naples, Florida, United States');
    assert.equal(freehireToRaw(job({ location: 'Milan, Lombardy, Italy' }))!.location, 'Milan, Lombardy, Italy');
  });

  it('so the filter on the place knows them', () => {
    const profile = {
      location: { label: 'Milano', searchWhere: 'Milano', radiusKm: 10, allowedPlaces: ['Milano'], allowRemote: false },
      tracks: [], exclude: { keywords: [] },
    } as unknown as Profile;
    const reason = (location: string) => filterJob({ title: 'Impiegato/a', location: placeOf(location) }, profile);
    assert.equal(reason('Milan, Lombardy, Italy'), null);
    for (const region of ['Lombardy', 'Piedmont', 'Tuscany', 'Latium', 'Apulia', 'Sicily', 'Sardinia', 'Abruzzi', 'Aosta Valley']) {
      assert.equal(reason(`${region}, Italy`), null, region);
    }
    assert.equal(reason('Turin, Piedmont, Italy')?.kind, 'out-of-area');
  });
});

describe('whether a freehire posting is still open', () => {
  it('keeps the last day to apply its search states, a real day only', () => {
    assert.equal(freehireToRaw(job({ application_deadline: '2027-01-15' }))?.applyBy, '2027-01-15');
    assert.equal(freehireToRaw(job({}))?.applyBy, undefined);
    assert.equal(freehireDay('2027-01-15T00:00:00Z'), '2027-01-15');
    for (const v of ['2027-06-31', '2027-13-01', '15/01/2027', '', null, undefined]) assert.equal(freehireDay(v), undefined);
  });

  it('reads when it closed, and nothing from a posting still open or a date it cannot read', () => {
    assert.equal(freehireClosedAt({ closed_at: '2026-12-01T08:00:00+01:00' }), '2026-12-01T07:00:00.000Z');
    assert.equal(freehireClosedAt({ closed_at: null }), undefined);
    assert.equal(freehireClosedAt({}), undefined);
    assert.equal(freehireClosedAt({ closed_at: 'presto' }), undefined);
  });
});

describe('freehire links', () => {
  it('say where the click comes from, and leave other links alone', () => {
    const go = 'https://freehire.me/api/v1/go/abc?src=api';
    assert.equal(freehireLink(go, 'telegram'), 'https://freehire.me/api/v1/go/abc?src=telegram');
    assert.equal(freehireLink('https://example.com/job?src=web', 'telegram'), 'https://example.com/job?src=web');
    assert.match(link(go, 'Apri'), /href="https:\/\/freehire\.me\/api\/v1\/go\/abc\?src=telegram"/);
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
    assert.deepEqual(freehireRemoteGeo('it'), [['countries', 'it'], ['countries_only', 'true']]);
    assert.deepEqual(freehireRemoteGeo('americas'), [['regions', 'north_america'], ['regions', 'latam']]);
    assert.deepEqual(freehireRemoteGeo('world'), []);
  });
  it('marks remote postings so the filters read them as remote', () => {
    assert.equal(asRemote(freehireToRaw(job({}))!).location, 'Da remoto · Milano, IT');
    assert.equal(asRemote(freehireToRaw(job({ location: '' }))!).location, 'Da remoto');
  });
});

describe('the site a posting came through (#110 follow-up)', () => {
  it('is stored with the posting, and filled in later for one found before', async () => {
    const db = await import('../src/db.ts');
    const r = freehireToRaw(job({ public_slug: 'via-1', source: 'whatjobs-it' }))!;
    db.upsertJob(r);
    assert.equal(db.getJob('freehire:via-1')?.via, 'whatjobs-it');
    db.db.prepare("UPDATE jobs SET via = NULL WHERE id = 'freehire:via-1'").run();
    db.upsertJob(r);
    assert.equal(db.getJob('freehire:via-1')?.via, 'whatjobs-it');
  });

  it('and one that LinkedIn gives too is shown once', async () => {
    const db = await import('../src/db.ts');
    const same = { title: 'Addetto/a archivio di prova', company: 'Atlas' };
    db.upsertJob(freehireToRaw(job({ ...same, public_slug: 'li-1', source: 'linkedin', location: 'Milan, Lombardy, Italy', countries: ['it'] }))!);
    db.upsertJob({ ...same, source: 'linkedin', sourceId: '334', location: 'Milano, Lombardia, Italia', url: 'https://www.linkedin.com/jobs/view/334' });
    assert.equal(db.getJob('freehire:li-1')?.duplicate_of, null);
    assert.equal(db.getJob('linkedin:334')?.duplicate_of, 'freehire:li-1');
  });
});

describe('what a freehire search leaves out (#255)', () => {
  it('always Indeed and Adzuna, each as its own value', () => {
    const p = baseParams('impiegato', false);
    assert.deepEqual(p.getAll('source_exclude'), ['indeed', 'adzuna']);
    assert.equal(p.get('source_type_exclude'), null);
    assert.equal(p.get('q'), 'impiegato');
  });

  it('every other job site too, when Impostazioni asks for company pages only (off at first)', () => {
    assert.equal(freehireCompanyPagesOnly(), false);
    assert.equal(baseParams('impiegato').get('source_type_exclude'), null);
    assert.equal(updateSettings({ freehireCompanyPagesOnly: true }), undefined);
    assert.equal(freehireCompanyPagesOnly(), true);
    assert.equal(baseParams('impiegato').get('source_type_exclude'), 'aggregator');
    assert.equal(updateSettings({ freehireCompanyPagesOnly: false }), undefined);
    assert.equal(baseParams('impiegato').get('source_type_exclude'), null);
  });
});
