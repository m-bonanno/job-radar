import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayStart, daysLeftInMonth, nextDay, TIME_ZONE, weekInMonth, weekResetAt, weeklyShare } from '../src/time.ts';
import { restartDay, timeUntil } from '../../web/src/lib/format.ts';

describe('spreading a monthly allowance over the weeks', () => {
  it('counts the days left, today included', () => {
    assert.equal(daysLeftInMonth('2026-12-02'), 30);
    assert.equal(daysLeftInMonth('2026-12-31'), 1);
    assert.equal(daysLeftInMonth('2028-02-29'), 1);
  });

  it('cuts the weeks at the month boundaries', () => {
    // Wednesday 2 December 2026: the week began on Monday 30 November, in the month before
    assert.deepEqual(weekInMonth('2026-12-02'), { start: '2026-12-01', days: 6 });
    assert.deepEqual(weekInMonth('2026-12-09'), { start: '2026-12-07', days: 7 });
    // Thursday 31 December: the week goes on into January
    assert.deepEqual(weekInMonth('2026-12-31'), { start: '2026-12-28', days: 4 });
  });

  it('gives the week its share of what was left when it began', () => {
    assert.equal(weeklyShare(900, 0, '2026-12-02'), 175);
    assert.equal(weeklyShare(900, 175, '2026-12-09'), 203);
    assert.equal(weeklyShare(900, 900, '2026-12-16'), 0);
    // The last days of the month get all that is left
    assert.equal(weeklyShare(900, 700, '2026-12-30'), 200);
  });
});

describe('when free limits start again', { skip: TIME_ZONE !== 'Europe/Rome' && 'the expected times are in Italian time' }, () => {
  it('finds the local midnight of a day, also on daylight-saving days', () => {
    assert.equal(dayStart('2026-12-07').toISOString(), '2026-12-06T23:00:00.000Z');
    assert.equal(dayStart('2026-07-01').toISOString(), '2026-06-30T22:00:00.000Z');
    // Clocks go forward on 29 March 2026 and back on 25 October 2026 (at 2-3 a.m., after midnight)
    assert.equal(dayStart('2026-03-29').toISOString(), '2026-03-28T23:00:00.000Z');
    assert.equal(dayStart('2026-03-30').toISOString(), '2026-03-29T22:00:00.000Z');
    assert.equal(dayStart('2026-10-25').toISOString(), '2026-10-24T22:00:00.000Z');
    assert.equal(dayStart('2026-10-26').toISOString(), '2026-10-25T23:00:00.000Z');
  });

  it('gives the next day across months and years', () => {
    assert.equal(nextDay('2026-12-02'), '2026-12-03');
    assert.equal(nextDay('2026-12-31'), '2027-01-01');
    assert.equal(nextDay('2028-02-28'), '2028-02-29');
  });

  it("restarts the weekly share at the midnight after the week's last day", () => {
    // The week of 2 December 2026 runs from Tuesday 1 (the month's first day) to Sunday 6
    assert.equal(weekResetAt('2026-12-02').toISOString(), '2026-12-06T23:00:00.000Z');
    assert.equal(weekResetAt('2026-12-06').toISOString(), '2026-12-06T23:00:00.000Z');
    // A whole week in the month: Monday 7 to Sunday 13
    assert.equal(weekResetAt('2026-12-09').toISOString(), '2026-12-13T23:00:00.000Z');
    // The last week is cut at the month's end: Monday 28 to Thursday 31, the new month starts a new share
    assert.equal(weekResetAt('2026-12-30').toISOString(), '2026-12-31T23:00:00.000Z');
  });
});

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

  it('names the day it restarts on', { skip: Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Europe/Rome' && 'local time' }, () => {
    assert.equal(restartDay('2026-12-06T23:00:00.000Z'), 'lunedì 7');
  });
});
