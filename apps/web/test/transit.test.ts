import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hhmm, prettyStop } from '../src/lib/transit.ts';

// Bus stops and times in «Come arrivare» (lib/transit.ts): the timetables write the stops in capitals

describe('bus stop names', () => {
  it('writes the words with a capital initial and keeps the acronyms of the signs in capitals', () => {
    assert.equal(prettyStop('V. XX SETTEMBRE'), 'V. XX Settembre');
    assert.equal(prettyStop('V.XIV SETTEMBRE MM'), 'V. XIV Settembre MM');
    assert.equal(prettyStop('STAZIONE FS.'), 'Stazione FS.');
  });

  it('drops the province and reads underscores as spaces and backquotes as apostrophes', () => {
    assert.equal(prettyStop('FONTIVEGGE (PG)'), 'Fontivegge');
    assert.equal(prettyStop('PIAZZA_ITALIA'), 'Piazza Italia');
    assert.equal(prettyStop('SANT`ANNA'), "Sant'Anna");
  });

  it('capitalises each part of a name joined by a hyphen, and leaves no extra spaces', () => {
    assert.equal(prettyStop('VIA ROMA-CENTRO'), 'Via Roma-Centro');
    assert.equal(prettyStop(' VIA  ROMA '), 'Via Roma');
  });
});

describe('bus times', () => {
  it('drops the leading zero of the hour only', () => {
    assert.equal(hhmm('09:00'), '9:00');
    assert.equal(hhmm('00:15'), '0:15');
    assert.equal(hhmm('10:30'), '10:30');
  });
});
