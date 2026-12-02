import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { daysLeftInMonth, weekInMonth, weeklyShare } from '../src/time.ts';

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
