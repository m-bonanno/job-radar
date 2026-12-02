import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  counterKey, createMatch, db, deleteProfileData, getSetting, profileKey, profileKeys, pruneOld, saveAreaPlaces, saveCompanyInfo,
  savePlace, setSetting, setUserState, upsertJob,
} from '../src/db.ts';
import { notifyKey } from '../src/bot.ts';

// The daily clean-up and the keys a profile leaves in settings, on the scratch database of test/setup.ts

const old = new Date(Date.now() - 100 * 86_400_000).toISOString();
const has = (table: string, key: string) => db.prepare(`SELECT 1 FROM ${table} WHERE key = ?`).get(key) !== undefined;
/** A job first seen `firstSeen`, from the employer `companyKey` */
const job = (id: string, companyKey: string | null, firstSeen = new Date().toISOString()) => {
  const { row } = upsertJob({ source: 'freehire', sourceId: id, title: 'Segretario/a', company: `Studio ${id}`, location: 'Rho', url: `https://example.com/${id}` });
  db.prepare('UPDATE jobs SET company_key = ?, first_seen_at = ? WHERE id = ?').run(companyKey, firstSeen, row.id);
  return row.id;
};
/** What public pages say about an employer, looked up at `at` */
const about = (key: string, at: string) => saveCompanyInfo(key, { checkedAt: at, about: 'Studio di Rho.' });

describe('the daily clean-up (pruneOld)', () => {
  it('forgets old jobs (not saved ones), and what is said about an employer no job names any more', () => {
    const gone = job('old-1', 'gone|rho', old);
    const saved = job('old-saved', 'saved|rho', old);
    createMatch(gone, 'p', 'segretario', null);
    createMatch(saved, 'p', 'segretario', null);
    setUserState(saved, 'p', 'saved');
    about('gone|rho', old);
    about('saved|rho', old);
    about('fresh|rho', new Date().toISOString());
    about('named|rho', old);
    job('new-1', 'named|rho');

    const r = pruneOld();
    assert.equal(r.jobs, 1);
    assert.equal(db.prepare('SELECT 1 FROM jobs WHERE id = ?').get(gone), undefined);
    assert.ok(db.prepare('SELECT 1 FROM jobs WHERE id = ?').get(saved));
    // What is said about an employer goes when it is old and no job left names it
    assert.equal(has('company_info', 'gone|rho'), false);
    assert.equal(has('company_info', 'saved|rho'), true);
    assert.equal(has('company_info', 'named|rho'), true);
    assert.equal(has('company_info', 'fresh|rho'), true);
    assert.equal(r.about, 1);
  });

  it('forgets old place and area lookups', () => {
    savePlace('rho', { lat: 45.5, lon: 9.0 });
    savePlace('vecchio', { lat: 45.6, lon: 9.1 });
    db.prepare(`UPDATE geo_places SET checked_at = ? WHERE key = 'vecchio'`).run(old);
    saveAreaPlaces('rho|10', { districts: [], towns: [] });
    saveAreaPlaces('vecchio|10', { districts: [], towns: [] });
    db.prepare(`UPDATE area_places SET checked_at = ? WHERE key = 'vecchio|10'`).run(old);
    const r = pruneOld();
    assert.deepEqual([r.places, r.areas], [1, 1]);
    assert.equal(has('geo_places', 'rho'), true);
    assert.equal(has('area_places', 'rho|10'), true);
    assert.equal(has('area_places', 'vecchio|10'), false);
  });

  it('removes the counters of months, weeks and days that are over, and nothing else', () => {
    const now = new Date('2026-12-16T10:00:00Z');
    const before = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const current = [counterKey('braveMonth', now), counterKey('braveWeek', now), counterKey('adzunaDay', now)];
    const past = [counterKey('braveMonth', before(30)), counterKey('braveWeek', before(7)), counterKey('adzunaDay', before(1))];
    for (const key of [...current, ...past, 'secret:brave.apiKey', 'aliveAt']) setSetting(key, '5');
    assert.equal(pruneOld(now).counters, 3);
    for (const key of [...current, 'secret:brave.apiKey', 'aliveAt']) assert.equal(getSetting(key), '5', key);
    for (const key of past) assert.equal(getSetting(key), undefined, key);
  });

  it('keeps the counters\' keys as they were, so this month\'s searches still count after an update', () => {
    const at = new Date('2026-12-02T10:00:00Z');
    assert.equal(counterKey('braveMonth', at), 'braveSearches:2026-12');
    assert.equal(counterKey('braveWeek', at), 'braveSearchesWeek:2026-12-01');
    assert.equal(counterKey('braveWeek', new Date('2026-12-09T10:00:00Z')), 'braveSearchesWeek:2026-12-07');
    assert.equal(counterKey('adzunaDay', at), 'adzuna:calls:2026-12-02');
  });
});

describe('the keys a profile leaves in settings', () => {
  it('are the ones the code writes, and all go with the profile', () => {
    assert.equal(notifyKey('anna'), 'notifyEnabledAt:anna');
    assert.equal(profileKey('quietDay', 'anna'), 'quietDay:anna');
    for (const id of ['anna', 'bruno']) for (const key of profileKeys(id)) setSetting(key, '2026-12-01');
    deleteProfileData('anna');
    for (const key of profileKeys('anna')) assert.equal(getSetting(key), undefined, key);
    for (const key of profileKeys('bruno')) assert.equal(getSetting(key), '2026-12-01', key);
  });
});
