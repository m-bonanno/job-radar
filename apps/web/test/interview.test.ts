import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tripAsk, whenText } from '../src/lib/interview.ts';

// «Preparati al colloquio» (#268, lib/interview.ts): the interview's day and time in words, and the timetable asked
// for the way there

describe('preparati al colloquio', () => {
  it('says when in words, only once both day and time are there', () => {
    assert.equal(whenText('2026-12-08', '10:00'), 'martedì 8 dicembre alle 10:00');
    assert.equal(whenText('2026-12-08', ''), '');
    assert.equal(whenText('', '10:00'), '');
  });

  it('asks the timetable of that day, to be there 10 minutes early', () => {
    assert.deepEqual(tripAsk('2026-12-08', '10:00', {}), { day: 'weekday-school', start: '09:50', end: '11:00' });
    assert.equal(tripAsk('2026-12-08', '10:00', { commute: { day: 'weekday-holiday' } as never })?.day, 'weekday-holiday');
    assert.equal(tripAsk('2026-12-12', '09:00', {})?.day, 'saturday');
    assert.equal(tripAsk('2026-12-13', '09:00', {})?.day, 'sunday');
    assert.equal(tripAsk('2026-12-08', '00:05', {}), null);
    assert.equal(tripAsk('2026-12-08', '', {}), null);
  });
});
