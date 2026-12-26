import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { inSchoolPeriod } from '../../../shared/rules.ts';
import { gtfsNetwork, gtfsNetworks, memoryFeed, modeOf, parseCsv, readFeed, referenceDates, zipFeed } from '../src/transit/gtfs.ts';
import { route } from '../src/transit/router.ts';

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
    assert.deepEqual([trip('T1').validFrom, trip('T1').validUntil], ['2026-11-01', '2027-06-30']);
  });

  it('finds every kind of day in a feed about to end, back in the weeks it already ran', () => {
    // Monday to Friday until Saturday 12 December 2026: its only Tuesday left is 8 December, a holiday
    const weekdays = { weekdays: [false, true, true, true, true, true, false], start: '2026-07-26', end: '2026-12-12', added: new Set<string>(), removed: new Set<string>() };
    const ref = referenceDates(new Map([['WK', weekdays]]), '2026-12-05');
    assert.equal(ref.get('S1'), '2026-12-07');
    assert.equal(ref.get('S2'), '2026-12-07', 'the holiday runs as another day of its week');
    assert.equal(ref.get('N2'), '2026-09-08', 'a summer Tuesday, not a school one');
    const october = referenceDates(new Map([['WK', { ...weekdays, start: '2027-10-04', end: '2027-10-09' }]]), '2027-10-04');
    assert.equal(october.get('S1'), '2027-10-05', 'San Francesco, a holiday since 2026');
  });

  it('offers the weekday buses whatever the day the feed is read, and however its services are split', async () => {
    type Row = [week: string, from: string, to: string, minute: number];
    /** The minutes past seven of the buses offered from Monday to Friday, in a feed with a service and its run for each row */
    const offered = async (today: string, rows: Row[], { except = [] as string[], period = 'S', on = today } = {}) => {
      const files = readFeed(dir);
      files.set('calendar.txt', ['service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', ...rows.map(([week, from, to], i) => `W${i},${[...week]},${from},${to}`)].join('\n'));
      files.set('calendar_dates.txt', ['service_id,date,exception_type', ...except].join('\n'));
      files.set('trips.txt', ['route_id,service_id,trip_id', ...rows.map((_, i) => `R1,W${i},T${i}`)].join('\n'));
      files.set('stop_times.txt', ['trip_id,departure_time,stop_id,stop_sequence', ...rows.map(([, , , m], i) => `T${i},7:${m}:00,S1,1\nT${i},8:00:00,S3,2`)].join('\n'));
      const { trips } = await gtfsNetwork(memoryFeed(files), today);
      const every = (days: string[]) => [1, 2, 3, 4, 5].every((d) => days.includes(`${period}${d}`));
      return trips.filter((t) => every(t.days) && t.validUntil! >= on).map((t) => t.stops[0]!.time - 7 * 60);
    };
    const winter: Row = ['1111100', '20260914', '20270608', 0];
    assert.deepEqual(await offered('2027-03-24', [winter], { except: ['W0,20270329,2'] }), [0], 'Easter Monday next week');
    const change = (last: string, first: string): Row[] => [['1111100', '20260914', last, 0], ['1111100', first, '20270608', 10], ['1111100', first, '20270608', 20]];
    assert.deepEqual(await offered('2027-02-10', change('20270214', '20270215')), [10, 20], 'a new timetable from next Monday');
    assert.deepEqual(await offered('2027-02-10', change('20270228', '20270301')), [0], 'one that is still weeks away');
    // The day it starts, the week before is of one that is over, also when a run misses a day in each of the next two
    assert.deepEqual(await offered('2027-02-01', change('20270131', '20270201'), { except: ['W1,20270203,2', 'W2,20270210,2'] }), [20]);
    const some: Row[] = [...change('20270131', '20270201'), ['1111100', '20260914', '20270608', 30], ['1111100', '20260914', '20270608', 40]];
    assert.deepEqual(await offered('2027-02-01', some, { except: ['W3,20270203,2', 'W4,20270210,2'] }), [10, 20, 40], 'only some lines have a new one');
    assert.deepEqual(await offered('2027-06-07', [['1111100', '20260914', '20270606', 0], ['1111100', '20270607', '20270829', 10]]), [10]);
    // A file of three weeks around New Year, with Saturday's buses on 31 December
    const holidays = ['1225', '1231'].map((d) => `W0,2026${d},2`).concat('W1,20261231,1', 'W0,20270101,2', 'W0,20270106,2');
    assert.deepEqual(await offered('2026-12-26', [['1111100', '20261221', '20270110', 0], ['0000010', '20261221', '20270110', 10]], { except: holidays }), [0]);
    assert.deepEqual(await offered('2027-03-06', [['1111100', '20260914', '20270310', 0], ['0000001', '20260914', '20270314', 0]]), [0], 'its last week, cut short');
    assert.deepEqual(await offered('2027-07-15', [winter, ['1111100', '20270609', '20270914', 10]]), [10], 'school days asked in summer');
    // Monday to Thursday and Friday apart; the Christmas break, with its two holidays on a Friday
    const split: Row[] = [['1111000', '20260914', '20261222', 0], ['0000100', '20260914', '20261222', 0], ['1111100', '20261223', '20270106', 10]];
    const except = ['W2,20261225,2', 'W2,20270101,2'];
    assert.deepEqual([await offered('2026-12-02', split, { except }), await offered('2026-12-02', split, { except, period: 'N' })], [[0], [10]]);
    // Before the break the buses of now, not January's; in it, with a feed that ends before a whole school week, the ones of before
    const after: Row[] = [['1111100', '20260914', '20261222', 0], ['1111100', '20261223', '20270106', 10], ['1111100', '20270107', '20270608', 20]];
    assert.deepEqual([await offered('2026-12-15', after), await offered('2026-12-25', after)], [[0], [20]]);
    const removed = ['23', '24', '25', '28', '29', '30', '31'].map((d) => `W0,202612${d},2`);
    const brief: Row[] = [['1111100', '20260914', '20261231', 0], ['1111100', '20261223', '20261231', 10]];
    assert.deepEqual([await offered('2026-12-25', brief, { except: removed }), await offered('2026-12-25', brief, { except: removed, period: 'N' })], [[0], [10]]);
    const works: Row[] = [...brief, ['1111110', '20260914', '20261231', 5], ['1111100', '20261201', '20261218', 20]];
    assert.deepEqual(await offered('2026-12-25', works, { except: removed }), [0, 5], 'also when a small service of those weeks is over');
    assert.deepEqual(await offered('2026-12-25', [['1111100', '20260914', '20261222', 0], brief[1]!]), [10], 'unless they have ended');
    // The same run on Saturdays too, for longer: on weekdays it ends when its own service does
    const saturdays: Row[] = [['1111100', '20260914', '20270228', 0], ['0000010', '20260914', '20270630', 0]];
    assert.deepEqual([await offered('2027-02-22', saturdays), await offered('2027-02-22', saturdays, { on: '2027-03-03' })], [[0], []]);
    // «Periodo senza scuola» left on in spring, with a holiday timetable that was Christmas's only
    assert.deepEqual(await offered('2027-02-10', [['1111100', '20270107', '20270608', 0], ['1111100', '20261223', '20270106', 10]], { period: 'N' }), [0]);
    // A town's own holiday next week, for services split by day: the week after it
    const byDay: Row[] = [['1111000', '20260914', '20270608', 0], ['0000100', '20260914', '20270608', 0]];
    assert.deepEqual(await offered('2027-03-24', byDay, { except: ['W0,20270329,2'] }), [0]);
    // (with Sunday's buses on it, as most companies do, or others of its own; one bus runs every day)
    const sunday: Row[] = [['1111110', '20260914', '20270608', 0], ['0000001', '20260914', '20270608', 10], ['1111111', '20260914', '20270608', 20]];
    for (const today of ['2027-03-22', '2027-03-24', '2027-03-28', '2027-03-30']) {
      assert.deepEqual(await offered(today, sunday, { except: ['W0,20270329,2', 'W1,20270329,1'] }), [0, 20], today);
    }
    const own: Row[] = [sunday[0]!, sunday[1]!, ['0000000', '20260914', '20270608', 20]];
    assert.deepEqual(await offered('2027-03-24', own, { except: ['W0,20270329,2', 'W2,20270329,1'] }), [0]);
    assert.deepEqual(await offered('2027-02-11', [['1111111', '20260914', '20270608', 0]], { except: ['W0,20270217,2'] }), [0], 'the only one, every day');
    const each = [0, 1, 2, 3, 4].map((d): Row => ['0000000'.slice(0, d) + '1' + '000000'.slice(d), '20260914', '20270608', 0]);
    assert.deepEqual(await offered('2027-02-10', each, { except: ['W2,20270217,2'] }), [0]);
    assert.deepEqual(await offered('2027-02-10', [...each, sunday[1]!], { except: ['W2,20270217,2', 'W5,20270217,1'] }), [0]);
    // The same in a feed of two weeks, not started yet: only the other one says what is usual
    const two = (rows: Row[]) => rows.map(([week, , , minute]): Row => [week, '20270201', '20270214', minute]);
    assert.deepEqual(await offered('2027-01-30', two([...byDay, sunday[1]!]), { except: ['W1,20270205,2', 'W2,20270205,1'] }), [0]);
    assert.deepEqual(await offered('2027-01-30', two([winter, own[2]!]), { except: ['W0,20270203,2', 'W1,20270203,1'] }), [0]);
    assert.deepEqual(await offered('2027-01-05', byDay, { except: ['W1,20270115,2'] }), [0], 'read in the break, before a week with a holiday');
    // Three days without school in February, with two services of their own
    const [closed, none] = [['20270208', '20270209', '20270210'], '0000000'];
    const carnival: Row[] = [winter, [none, '20260914', '20270608', 10], [none, '20260914', '20270608', 20], ['1111100', '20260914', '20270608', 30]];
    for (const today of ['2027-01-28', '2027-02-03', '2027-02-11']) {
      assert.deepEqual(await offered(today, carnival, { except: closed.flatMap((d) => [`W0,${d},2`, `W1,${d},1`, `W2,${d},1`]) }), [0, 30], today);
    }
    // School buses only: none in the Christmas break, nor for «Periodo senza scuola»
    const break_ = [...removed, ...['01', '04', '05', '06'].map((d) => `W0,202701${d},2`)];
    assert.deepEqual([await offered('2026-12-18', [winter], { except: break_, period: 'N' }), await offered('2026-12-18', [winter], { except: break_ })], [[], [0]]);
    // Valid for a week, from a Tuesday; and for no day at all
    assert.deepEqual(await offered('2027-02-04', [['1111100', '20270202', '20270208', 0]]), [0]);
    assert.deepEqual(referenceDates(new Map([['NEVER', { weekdays: Array(7).fill(false), start: '9999-12-31', end: '0000-01-01', added: new Set(), removed: new Set(['2026-12-25']) }]]), '2026-12-25').size, 0);
    // A service for each date, asked for on the Saturday before the feed is read again
    const dates = ['08', '09', '10', '11', '12', '15'].map((d): Row => ['0000000', `202702${d}`, `202702${d}`, 0]);
    assert.deepEqual(await offered('2027-02-08', dates, { except: dates.map(([, d], i) => `W${i},${d},1`), on: '2027-02-13' }), [0]);
    // (one that ends soon after Christmas, read in the last days of school)
    const daily = ['14', '15', '16', '17', '18', '21', '22', '23', '28', '29', '30', '31'].map((d): Row => [none, `202612${d}`, `202612${d}`, d < '23' ? 0 : 10]);
    assert.deepEqual(await offered('2026-12-22', daily, { except: daily.map(([, d], i) => `W${i},${d},1`), on: '2026-12-14' }), [0]);
  });

  it('keeps stop times in order, past midnight, without stops it only passes', () => {
    assert.deepEqual(trip('T1').stops.map((s) => s.stop), ['Stazione', 'Piazza Roma', 'Via Roma\tS3']);
    assert.deepEqual(trip('T3').stops.map((s) => s.time), [23 * 60 + 50, 24 * 60 + 5, 24 * 60 + 30]);
  });

  it('is taken only where one may get on, left only where one may get off, and not when it must be booked', async () => {
    const files = readFeed(dir);
    // Out from the station to the far Via Roma and back; `on`, `off`: how one gets on, and off, at the station
    const rides = async (on: string, off: string) => {
      files.set('trips.txt', 'route_id,service_id,trip_id\nR1,WK,OUT\nR1,WK,BACK\n');
      files.set('stop_times.txt', `trip_id,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\nOUT,07:00:00,S1,1,${on},1\nOUT,07:05:00,S2,2,${on === '2' ? 2 : 0},0\nOUT,07:40:00,S4,3,1,0\n`
        + `BACK,18:00:00,S4,1,0,1\nBACK,18:35:00,S2,2,0,0\nBACK,18:40:00,S1,3,1,${off}\n`);
      const network = { ...(await gtfsNetwork(memoryFeed(files), '2026-12-02')), feeds: null, version: `${on}${off}` };
      const [home, work] = [{ lat: 45.7, lon: 9.67, label: 'casa' }, { lat: 45.8, lon: 9.8, label: 'lavoro' }];
      const ask = { day: 'weekday-school', date: '2026-12-02' } as const;
      return [route(network, { ...ask, from: home, to: work, time: 9 * 60, mode: 'arrive' }), route(network, { ...ask, from: work, to: home, time: 17 * 60, mode: 'depart' })]
        .map((r) => r.itineraries[0]?.legs.flatMap((l) => (l.kind === 'bus' ? [`${l.from} > ${l.to}`] : [])).join());
    };
    const far = 'Via Roma\tS4';
    assert.deepEqual(await rides('0', '0'), [`Stazione > ${far}`, `${far} > Stazione`]);
    assert.deepEqual(await rides('1', '1'), [`Piazza Roma > ${far}`, `${far} > Piazza Roma`]);
    assert.deepEqual(await rides('2', '2'), [undefined, `${far} > Piazza Roma`], 'to book by phone');
    assert.equal((await rides('3', '3'))[0], `Stazione > ${far}`, 'just a sign to the driver');
  });

  it('reads a line that runs «every 20 minutes», and a stop with no time of its own', async () => {
    const files = readFeed(dir);
    files.set('trips.txt', 'route_id,service_id,trip_id\nR1,WK,T1\n');
    files.set('stop_times.txt', 'trip_id,departure_time,stop_id,stop_sequence\nT1,00:00:00,S4,1\nT1,00:30:00,S1,2\nT1,,S2,3\nT1,00:40:00,S3,4\n');
    files.set('frequencies.txt', 'trip_id,start_time,end_time,headway_secs\nT1,07:00:00,08:00:00,1200\nT1,08:00:00,08:30:00,1800\n');
    // (it starts far from home: the stop is not kept, its time counts)
    const { trips } = await gtfsNetwork(memoryFeed(files), '2026-12-02', { keep: (lat) => lat < 45.75 });
    assert.deepEqual(trips.map((t) => t.stops.map((s) => s.time - 7 * 60)), [[30, 35, 40], [50, 55, 60], [70, 75, 80], [90, 95, 100]]);
    assert.deepEqual(trips[0]!.stops.map((s) => s.stop), ['Stazione', 'Piazza Roma', 'Via Roma']);
    // A big metro far from home, in the same feed, takes no room
    files.set('trips.txt', ['route_id,service_id,trip_id', 'R1,WK,T1', ...Array.from({ length: 900 }, (_, i) => `R1,WK,FAR${i}`)].join('\n'));
    files.set('stop_times.txt', ['trip_id,departure_time,stop_id,stop_sequence', 'T1,07:00:00,S1,1', 'T1,07:10:00,S3,2',
      ...Array.from({ length: 900 }, (_, i) => Array.from({ length: 30 }, (_, k) => `FAR${i},05:${10 + k}:00,S4,${k}`)).flat()].join('\n'));
    files.set('frequencies.txt', ['trip_id,start_time,end_time,headway_secs', ...Array.from({ length: 900 }, (_, i) => `FAR${i},05:00:00,24:00:00,300`)].join('\n'));
    assert.equal((await gtfsNetwork(memoryFeed(files), '2026-12-02', { keep: (lat) => lat < 45.75 })).trips.length, 1);
  });

  it('estimates the time of a stop that has none by how far along it is, never by the number of stops', async () => {
    const files = readFeed(dir);
    // Three stops in the village, 300 m apart, then 12 km to the town
    files.set('stops.txt', 'stop_id,stop_name,stop_lat,stop_lon\nA,Chiesa,45.5,9.2\nB,Scuole,45.5027,9.2\nC,Bivio,45.5054,9.2\nD,Centro,45.6132,9.2\nE,Lontana,46.5,9.2\n');
    files.set('trips.txt', 'route_id,service_id,trip_id\nR1,WK,OUT\nR1,WK,BACK\nR1,WK,FAR\n');
    files.set('stop_times.txt', 'trip_id,departure_time,stop_id,stop_sequence\nOUT,08:00:00,A,1\nOUT,,B,2\nOUT,,C,3\nOUT,08:20:00,D,4\n'
      + 'BACK,18:00:00,D,1\nBACK,,C,2\nBACK,,B,3\nBACK,18:20:00,A,4\nFAR,00:00:00,A,1\nFAR,,B,2\nFAR,01:30:00,E,3\nFAR,03:00:00,D,4\n');
    files.set('frequencies.txt', 'trip_id,start_time,end_time,headway_secs\nFAR,10:00:00,10:30:00,3600\n');
    const { trips } = await gtfsNetwork(memoryFeed(files), '2026-12-02', { keep: (lat) => lat < 46 });
    const times = (id: string) => trips.find((t) => t.id.startsWith(`gtfs:${id}`))!.stops.map((s) => `${s.stop} ${Math.floor(s.time / 60)}:${String(s.time % 60).padStart(2, '0')}`).join(', ');
    assert.equal(times('OUT'), 'Chiesa 8:00, Scuole 8:00, Bivio 8:00, Centro 8:20');
    assert.equal(times('BACK'), 'Centro 18:00, Bivio 18:19, Scuole 18:19, Chiesa 18:20');
    assert.equal(times('FAR'), 'Chiesa 10:00, Centro 13:00', 'the way goes by a stop that is not kept');
  });

  it('merges platforms of one stop, keeps far-apart stops with the same name apart', () => {
    assert.ok(net.stops.Stazione);
    assert.equal(trip('T2').stops.at(-1)!.stop, 'Stazione');
    assert.ok(net.stops['Via Roma\tS3'] && net.stops['Via Roma\tS4']);
    assert.equal(net.stops.Stazione!.source, 'gtfs');
  });

  it('is one stop for two poles side by side, also with a third of that name further away', async () => {
    const files = readFeed(dir);
    files.set('stops.txt', 'stop_id,stop_name,stop_lat,stop_lon\nP1,Stazione,45.7,9.67\nFAR,Stazione,45.7012,9.67\nP2,Stazione,45.7001,9.67\nP3,Stazione,45.7013,9.67\n');
    files.set('trips.txt', 'route_id,service_id,trip_id\nR1,WK,T\n');
    files.set('stop_times.txt', 'trip_id,departure_time,stop_id,stop_sequence\nT,07:00:00,P1,1\nT,07:01:00,FAR,2\nT,07:02:00,P2,3\nT,07:03:00,P3,4\n');
    const { trips } = await gtfsNetwork(memoryFeed(files), '2026-12-02');
    assert.deepEqual(trips[0]!.stops.map((s) => s.stop), ['Stazione\tP1', 'Stazione\tFAR', 'Stazione\tP1', 'Stazione\tFAR']);
  });

  it('counts the walk to another stop of the same name, 300 m away, when one changes there', async () => {
    const files = readFeed(dir);
    files.set('stops.txt', 'stop_id,stop_name,stop_lat,stop_lon\nS1,Borgo,45.7,9.67\nS2,Stazione,45.75,9.67\nS3,Stazione,45.7527,9.67\nS4,Centro,45.8,9.67\n');
    files.set('trips.txt', 'route_id,service_id,trip_id\nR1,WK,BUS\nR1,WK,SOON\nR1,WK,LATER\n');
    files.set('stop_times.txt', `trip_id,departure_time,stop_id,stop_sequence\n${[['BUS', '07:00', 'S1', '07:20', 'S2'], ['SOON', '07:24', 'S3', '07:40', 'S4'], ['LATER', '07:40', 'S3', '07:56', 'S4']]
      .map(([t, a, from, b, to]) => `${t},${a}:00,${from},1\n${t},${b}:00,${to},2`).join('\n')}\n`);
    const network = { ...(await gtfsNetwork(memoryFeed(files), '2026-12-02')), feeds: null, version: 'walk' };
    const { itineraries } = route(network, { from: { lat: 45.7, lon: 9.67, label: 'casa' }, to: { lat: 45.8, lon: 9.67, label: 'lavoro' }, day: 'weekday-school', time: 6 * 60, mode: 'depart', date: '2026-12-02' });
    // Four minutes between the two rides, six on foot: the next one
    assert.deepEqual(itineraries.find((i) => i.best)!.legs.map((l) => (l.kind === 'walk' ? l.minutes : l.departure)), [1, '07:00', 6, '07:40', 1]);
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
    const files = readFeed(dir);
    files.set('calendar.txt', files.get('calendar.txt')!.replaceAll('20270630', '20261231'));
    assert.equal((await gtfsNetworks([{ id: 'a', files: memoryFeed(files) }, { id: 'b', files: await zipFeed(zip) }], '2026-12-02')).validTo, '2026-12-31', 'the first to end');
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
