import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assumedShift, DEFAULT_COMMUTE, isPartTime, JOB_ROLES, parseHHMM, personalize, ROLE_RENAMES } from '../../../shared/rules.ts';

describe('roles', () => {
  it('renames every old feminine label to a current role', () => {
    for (const [old, now] of Object.entries(ROLE_RENAMES)) {
      assert.ok((JOB_ROLES as readonly string[]).includes(now), `${old} -> ${now} is not in JOB_ROLES`);
      assert.ok(!(JOB_ROLES as readonly string[]).includes(old), `${old} is still in JOB_ROLES`);
    }
  });

  it('has no duplicates and ends with "Altro"', () => {
    assert.equal(new Set(JOB_ROLES).size, JOB_ROLES.length);
    assert.equal(JOB_ROLES.at(-1), 'Altro');
  });
});

describe('parseHHMM', () => {
  it('reads valid times as minutes', () => {
    assert.equal(parseHHMM('08:05'), 485);
    assert.equal(parseHHMM('9:00'), 540);
  });
  it('rejects invalid ones', () => {
    for (const bad of ['24:00', '12:60', 'nine', '', undefined]) assert.equal(parseHHMM(bad), undefined);
  });
});

describe('assumedShift', () => {
  const commute = {
    ...DEFAULT_COMMUTE,
    fullTime: { start: '08:30', end: '17:30' },
    weekend: { fullTime: { start: '10:00', end: '19:00' }, partTime: { start: '15:00', end: '19:00' } },
  };
  it('uses the weekday hours from Monday to Friday', () => {
    assert.deepEqual(assumedShift(commute, false, 'weekday-school'), { start: '08:30', end: '17:30' });
  });
  it('uses the weekend hours on Saturday and Sunday', () => {
    assert.deepEqual(assumedShift(commute, true, 'saturday'), { start: '15:00', end: '19:00' });
    assert.deepEqual(assumedShift(commute, false, 'sunday'), { start: '10:00', end: '19:00' });
  });
  it('falls back to the defaults', () => {
    assert.deepEqual(assumedShift(undefined, true), DEFAULT_COMMUTE.partTime);
  });
});

describe('isPartTime', () => {
  it('reads part-time from the contract, the title or the description', () => {
    assert.ok(isPartTime({ contract: 'Part-time' }));
    assert.ok(isPartTime({ title: 'Commessa part time' }));
    assert.ok(!isPartTime({ title: 'Impiegata amministrativa', contract: 'Tempo pieno' }));
  });
});

describe('personalize', () => {
  it('puts the first name in place of "la candidata" / "il candidato"', () => {
    assert.equal(personalize('La candidata possiede il diploma richiesto.', 'Maria Rossi'), 'Maria possiede il diploma richiesto.');
    assert.equal(personalize("Il profilo della candidata è adatto all'ufficio.", 'Maria'), "Il profilo di Maria è adatto all'ufficio.");
    assert.equal(personalize('Utile al candidato con patente.', 'Luca'), 'Utile a Luca con patente.');
  });
  it('leaves other text alone', () => {
    assert.equal(personalize('Le candidature si chiudono a maggio.', 'Maria'), 'Le candidature si chiudono a maggio.');
  });
});
