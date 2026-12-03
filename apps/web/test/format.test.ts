import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clock, plural, restartDay, timeAgo, timeUntil } from '../src/lib/format.ts';
import { homeDistanceText } from '../../../shared/rules.ts';

// Times and counts in words on the cards and in Stato (lib/format.ts); clipWords and payNote: details.test.ts

const inRome = Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/Rome';

describe('how long until a limit restarts, in words', () => {
  const now = Date.parse('2026-12-03T14:40:00.000Z');
  const later = (ms: number) => new Date(now + ms).toISOString();
  it('says days and hours, then hours and minutes, then minutes', () => {
    assert.equal(timeUntil(later(((3 * 24 + 9) * 60 + 20) * 60_000), now), '3 giorni e 9 ore');
    assert.equal(timeUntil(later(24 * 3_600_000), now), '1 giorno');
    assert.equal(timeUntil(later((25 * 60 + 5) * 60_000), now), '1 giorno e 1 ora');
    assert.equal(timeUntil(later((7 * 60 + 20) * 60_000), now), '7 ore e 20 minuti');
    assert.equal(timeUntil(later(60 * 60_000), now), '1 ora');
    assert.equal(timeUntil(later(20 * 60_000 + 30_000), now), '20 minuti');
    assert.equal(timeUntil(later(1 * 60_000), now), '1 minuto');
    assert.equal(timeUntil(later(30_000), now), 'meno di un minuto');
    assert.equal(timeUntil(later(-60_000), now), 'meno di un minuto');
  });

  it('names the day it restarts on', { skip: !inRome && 'local time' }, () => {
    assert.equal(restartDay('2026-12-06T23:00:00.000Z'), 'lunedì 7');
  });
});

describe('how long ago, in words', () => {
  const now = Date.parse('2026-12-03T14:40:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('says minutes, then hours, then days, «ieri» for one', () => {
    assert.equal(timeAgo(ago(20_000), now), 'ora');
    assert.equal(timeAgo(ago(12 * 60_000), now), '12 min fa');
    assert.equal(timeAgo(ago(59 * 60_000), now), '59 min fa');
    assert.equal(timeAgo(ago(60 * 60_000), now), '1 h fa');
    assert.equal(timeAgo(ago(23 * 3_600_000), now), '23 h fa');
    assert.equal(timeAgo(ago(24 * 3_600_000), now), 'ieri');
    assert.equal(timeAgo(ago(36 * 3_600_000), now), '2 giorni fa');
    assert.equal(timeAgo(ago(5 * 86_400_000), now), '5 giorni fa');
  });

  it('says «ora» for a time a little ahead (a clock running fast), and nothing without a time', () => {
    assert.equal(timeAgo(ago(-5 * 60_000), now), 'ora');
    assert.equal(timeAgo(null, now), '');
  });
});

describe('counts and clock times', () => {
  it('puts the word in the singular for one only', () => {
    assert.equal(plural(1, 'annuncio', 'annunci'), '1 annuncio');
    assert.equal(plural(3, 'annuncio', 'annunci'), '3 annunci');
    assert.equal(plural(0, 'annuncio', 'annunci'), '0 annunci');
  });

  it('writes the local time with two digits', { skip: !inRome && 'local time' }, () => {
    assert.equal(clock('2026-12-03T14:40:00.000Z'), '15:40');
    assert.equal(clock('2026-07-03T07:05:00.000Z'), '09:05');
  });
});

describe('the distance from home on a card', () => {
  it('says it is a straight line, and «circa» when the workplace is only the town\'s or the district\'s centre', () => {
    assert.equal(homeDistanceText(3.24, true), "3,2 km in linea d'aria");
    assert.equal(homeDistanceText(6.7, false), "circa 6,7 km in linea d'aria");
    assert.equal(homeDistanceText(23.4, false), "circa 23 km in linea d'aria");
  });
});
