import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { gtfsNetwork, gtfsNetworks, inSchoolPeriod, memoryFeed, modeOf, parseCsv, readFeed, referenceDates, zipFeed } from '../src/transit/gtfs.ts';

// An invented feed: one line, weekday and Sunday services, a night trip past midnight
const dir = fileURLToPath(new URL('./fixtures/gtfs', import.meta.url));
const zip = fileURLToPath(new URL('./fixtures/gtfs.zip', import.meta.url));
const net = await gtfsNetwork(memoryFeed(readFeed(dir)), '2026-12-02');
const trip = (id: string) => net.trips.find((t) => t.id === `gtfs:${id}`)!;

/** A zip with its files stored as they are (no compression), as some companies publish them */
function storedZip(files: Map<string, string>): string {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  const path = join(mkdtempSync(join(tmpdir(), 'gtfs-')), 'feed.zip');
  writeFileSync(path, Buffer.concat([...locals, cd, end]));
  return path;
}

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

  it('finds every kind of day in a feed about to end, back in the weeks it already ran', () => {
    // Monday to Friday until Saturday 12 December 2026: its only Tuesday left is 8 December, a holiday
    const weekdays = { weekdays: [false, true, true, true, true, true, false], start: '2026-07-26', end: '2026-12-12', added: new Set<string>(), removed: new Set<string>() };
    const ref = referenceDates(new Map([['WK', weekdays]]), '2026-12-05');
    assert.equal(ref.get('S1'), '2026-12-07');
    assert.equal(ref.get('S2'), '2026-12-01');
    assert.equal(ref.get('N2'), '2026-09-08', 'a summer Tuesday, not a school one');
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

  it('streams a zip file by file, row by row, to the same network', async () => {
    assert.deepEqual(await gtfsNetwork(await zipFeed(zip), '2026-12-02'), net);
  });

  it('reads a stored zip with Windows line ends, a BOM and a line break inside quotes', async () => {
    const files = readFeed(dir);
    files.set('trips.txt', '\uFEFFroute_id,service_id,trip_id,trip_headsign\r\nR1,WK,T1,"Via\r\nRoma"\r\nR1,SU,T2,Stazione\r\n');
    const read = await gtfsNetwork(await zipFeed(storedZip(files)), '2026-12-02');
    assert.equal(read.trips.find((t) => t.id === 'gtfs:T1')!.route, 'Via\nRoma');
    assert.equal(read.trips.length, 2);
  });

  it('keeps only the stops near home, and the trips that stop at two of them, cut to those', async () => {
    const near = await gtfsNetwork(memoryFeed(readFeed(dir)), '2026-12-02', { keep: (lat) => lat < 45.75 });
    assert.deepEqual(near.trips.find((t) => t.id === 'gtfs:T3')!.stops.map((s) => s.stop), ['Stazione', 'Piazza Roma']);
    // The far "Via Roma" is gone, so the near one needs no id to be told apart
    assert.deepEqual(Object.keys(near.stops).sort(), ['Piazza Roma', 'Stazione', 'Via Roma']);
    const none = await gtfsNetwork(memoryFeed(readFeed(dir)), '2026-12-02', { keep: () => false });
    assert.deepEqual([none.trips.length, Object.keys(none.stops).length], [0, 0]);
  });

  it('merges two feeds into one network: trips named after their feed, a stop both have is one stop', async () => {
    const two = await gtfsNetworks([{ id: 'a', files: memoryFeed(readFeed(dir)) }, { id: 'b', files: await zipFeed(zip) }], '2026-12-02');
    assert.equal(two.trips.length, 2 * net.trips.length);
    assert.ok(two.trips.some((t) => t.id === 'gtfs:a:T1') && two.trips.some((t) => t.id === 'gtfs:b:T1'));
    assert.deepEqual(Object.keys(two.stops).sort(), Object.keys(net.stops).sort());
    assert.equal(two.sources.length, 2);
  });

  it('knows each line\'s vehicle and company: trains are not buses', async () => {
    assert.equal(trip('T1').mode, undefined, 'a bus, as in the PDF timetables');
    assert.equal(trip('T1').operator, 'Bus di Esempio, linee urbane');
    const files = readFeed(dir);
    files.set('agency.txt', 'agency_id,agency_name,agency_url,agency_timezone\nA1,Bus di Esempio,https://bus.example,Europe/Rome\nA2,Treni di Esempio,https://treni.example,Europe/Rome\n');
    files.set('routes.txt', 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,A2,R4,Stazione - Via Roma,2\n');
    const trains = await gtfsNetwork(memoryFeed(files), '2026-12-02');
    assert.deepEqual([trains.trips[0]!.mode, trains.trips[0]!.operator], ['train', 'Treni di Esempio']);
    assert.deepEqual(['0', '1', '2', '3', '4', '7', '11', '109', '401', '700', '900', '1400', '', 'x'].map(modeOf),
      ['tram', 'metro', 'train', 'bus', 'ferry', 'funicular', 'bus', 'train', 'metro', 'bus', 'tram', 'funicular', 'bus', 'bus']);
  });

  it('says what is missing from a feed', async () => {
    const files = readFeed(dir);
    files.delete('stop_times.txt');
    await assert.rejects(gtfsNetwork(memoryFeed(files), '2026-12-02'), /manca stop_times\.txt/);
    await assert.rejects(zipFeed(fileURLToPath(new URL('./fixtures/gtfs/stops.txt', import.meta.url))), /non è uno zip/);
  });

  it('says where the timetable comes from', () => {
    assert.match(net.sources[0]!, /Bus di Esempio/);
    assert.equal(net.validFrom, '2026-11-01');
  });
});
