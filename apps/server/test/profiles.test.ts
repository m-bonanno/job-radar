import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { validateProfile } from '../src/profiles.ts';

const example = JSON.parse(readFileSync(new URL('../../../examples/profile.example.json', import.meta.url), 'utf8')) as Record<string, unknown>;

describe('validateProfile', () => {
  it('accepts the example profile', () => {
    const p = validateProfile(example, 'example');
    assert.notEqual(typeof p, 'string', String(p));
  });

  it('rejects bad ids, missing tracks and CV paths outside private/', () => {
    assert.match(String(validateProfile(example, '../evil')), /id del profilo/);
    assert.match(String(validateProfile({ ...example, tracks: [] }, 'x')), /tracks/);
    assert.match(String(validateProfile({ ...example, cvFiles: ['../../etc/passwd'] }, 'x')), /cvFiles/);
  });

  it('upgrades the old commute (one usual day) and fills the weekend with the weekday hours', () => {
    const p = validateProfile({
      ...example,
      commute: { day: 'saturday', fullTime: { start: '08:00', end: '16:00' }, partTime: { start: '08:00', end: '12:00' } },
    }, 'x');
    assert.ok(typeof p !== 'string');
    assert.equal(p.commute?.day, 'weekday-school');
    assert.deepEqual(p.commute?.weekend.fullTime, { start: '08:00', end: '16:00' });
  });

  it('keeps a known remote area only', () => {
    const ok = validateProfile({ ...example, location: { ...(example.location as object), remoteArea: 'eu' } }, 'x');
    const bad = validateProfile({ ...example, location: { ...(example.location as object), remoteArea: 'mars' } }, 'x');
    assert.ok(typeof ok !== 'string' && typeof bad !== 'string');
    assert.equal(ok.location.remoteArea, 'eu');
    assert.equal(bad.location.remoteArea, undefined);
  });

  it('keeps known travel modes only', () => {
    const p = validateProfile({ ...example, travel: { modes: ['car', 'bus', 'car', 'jetpack'], remoteOnly: false } }, 'x');
    assert.ok(typeof p !== 'string');
    assert.deepEqual(p.travel, { modes: ['car', 'bus'] });
  });

  it('keeps the «Turni e weekend» switch, as a yes or a no only', () => {
    const on = validateProfile({ ...example, shiftsOk: true }, 'x');
    assert.ok(typeof on !== 'string');
    assert.equal(on.shiftsOk, true);
    assert.match(String(validateProfile({ ...example, shiftsOk: 'sì' }, 'x')), /shiftsOk/);
  });

  it('rejects shifts that end before they start', () => {
    const bad = validateProfile({ ...example, commute: { fullTime: { start: '18:00', end: '09:00' } } }, 'x');
    assert.match(String(bad), /uscita/);
  });
});
