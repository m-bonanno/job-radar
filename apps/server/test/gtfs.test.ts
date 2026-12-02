import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gtfsNetwork, inSchoolPeriod, parseCsv, readFeed } from '../src/transit/gtfs.ts';

// An invented feed: one line, weekday and Sunday services, a night trip past midnight
const dir = fileURLToPath(new URL('./fixtures/gtfs', import.meta.url));
const zip = fileURLToPath(new URL('./fixtures/gtfs.zip', import.meta.url));
const net = gtfsNetwork(readFeed(dir), '2026-12-02');
const trip = (id: string) => net.trips.find((t) => t.id === `gtfs:${id}`)!;

describe('GTFS import', () => {
  it('reads the same files from a zip and from a folder', () => {
    assert.deepEqual([...readFeed(zip).keys()].sort(), [...readFeed(dir).keys()].sort());
    assert.equal(readFeed(zip).get('trips.txt'), readFeed(dir).get('trips.txt'));
  });

  it('parses quoted fields with commas', () => {
    assert.equal(parseCsv('a,b\n"x, y",2\n')[0]!.a, 'x, y');
    assert.equal(trip('T3').route, 'Notte, via Piazza Roma');
  });

  it('matches services to kinds of day', () => {
    for (const d of ['S1', 'S3', 'S5', 'N3'] as const) assert.ok(trip('T1').days.includes(d), d);
    assert.equal(trip('T1').days.includes('H'), false);
    assert.equal(trip('T1').days.includes('S6'), false);
    assert.deepEqual(trip('T2').days, ['H']);
    assert.equal(trip('T1').validUntil, '2027-06-30');
  });

  it('keeps stop times in order, past midnight, without stops it only passes', () => {
    assert.deepEqual(trip('T1').stops.map((s) => s.stop), ['Stazione', 'Piazza Roma', 'Via Roma (S3)']);
    assert.deepEqual(trip('T3').stops.map((s) => s.time), [23 * 60 + 50, 24 * 60 + 5, 24 * 60 + 30]);
  });

  it('merges platforms of one stop, keeps far-apart stops with the same name apart', () => {
    assert.ok(net.stops.Stazione);
    assert.equal(trip('T2').stops.at(-1)!.stop, 'Stazione');
    assert.ok(net.stops['Via Roma (S3)'] && net.stops['Via Roma (S4)']);
    assert.equal(net.stops.Stazione!.source, 'gtfs');
  });

  it('knows the school period roughly', () => {
    assert.equal(inSchoolPeriod('2026-12-02'), true);
    assert.equal(inSchoolPeriod('2026-12-28'), false);
    assert.equal(inSchoolPeriod('2027-07-15'), false);
  });

  it('says where the timetable comes from', () => {
    assert.match(net.sources[0]!, /Bus di Esempio/);
    assert.equal(net.validFrom, '2026-11-01');
  });
});
