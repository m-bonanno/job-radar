import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ServiceDay, Trip } from '../src/transit/parse.ts';
import { route } from '../src/transit/router.ts';
import type { Network } from '../src/transit/timetable.ts';

// Bus itineraries on a tiny invented network: stops in a row along a parallel, about 79 m per 0.001° of longitude

const WEEKDAYS: ServiceDay[] = ['S1', 'S2', 'S3', 'S4', 'S5'];
const hm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
let version = 0;

function network(stops: Record<string, [number, number]>, trips: [string, [string, string][]][]): Network {
  return {
    stops: Object.fromEntries(Object.entries(stops).map(([n, [lat, lon]]) => [n, { lat, lon, source: 'gtfs' as const, approximate: false }])),
    trips: trips.map(([line, times], i): Trip => ({
      id: `${line}-${i}`, line, route: line, dayType: 'feriale', days: WEEKDAYS,
      stops: times.map(([stop, t]) => ({ stop, time: hm(t) })),
      source: { file: 'test', page: 1, block: 1, column: i },
    })),
    sources: ['test'], validFrom: '2026-01-01', validTo: '2026-12-31', feeds: null, version: `test-${++version}`,
  };
}

const arriveBy9 = (net: Network, from: [number, number], to: [number, number]) => route(net, {
  from: { lat: from[0], lon: from[1], label: 'casa' }, to: { lat: to[0], lon: to[1], label: 'lavoro' },
  day: 'weekday-school', time: hm('09:00'), mode: 'arrive', date: '2026-06-03',
});

describe('bus itineraries', () => {
  it('recommends walking when it beats the buses, and drops bus detours far longer than the walk', () => {
    // Home and work 700 m apart; the only buses go through the centre, 3 km away, and back
    const net = network(
      { 'Casa nord': [45, 9.001], Centro: [45.03, 9.004], 'Lavoro sud': [45, 9.008] },
      [['1', [['Casa nord', '07:30'], ['Centro', '07:45']]], ['2', [['Centro', '08:00'], ['Lavoro sud', '08:15']]]],
    );
    const { itineraries } = arriveBy9(net, [45, 9], [45, 9.009]);
    assert.equal(itineraries.length, 1);
    const [walk] = itineraries;
    assert.deepEqual(walk!.legs.map((l) => l.kind), ['walk']);
    assert.equal(walk!.best, true);
    assert.equal(walk!.minutes, 13);
    assert.equal(walk!.arrive, '08:55');
  });

  it('recommends a direct bus over a long walk', () => {
    // Work 1.3 km away (24 minutes on foot), a bus from the corner to the door in 5
    const net = network({ Angolo: [45.0005, 9], Porta: [45.0115, 9] }, [['3', [['Angolo', '08:40'], ['Porta', '08:45']]]]);
    const { itineraries } = arriveBy9(net, [45, 9], [45.012, 9]);
    const best = itineraries.find((it) => it.best);
    assert.ok(best?.legs.some((l) => l.kind === 'bus'));
    const ride = best!.legs.find((l) => l.kind === 'bus');
    assert.deepEqual(ride && [ride.mode, ride.source], ['bus', 'orario linee notturne, pag. 1']);
  });

  it('says which vehicle a ride is and whose timetable it comes from (GTFS)', () => {
    const net = network({ Angolo: [45.0005, 9], Porta: [45.0115, 9] }, [['R4', [['Angolo', '08:40'], ['Porta', '08:45']]]]);
    net.trips[0] = { ...net.trips[0]!, mode: 'train', operator: 'Treni di Esempio', source: { file: 'gtfs', page: 0, block: 0, column: 0 } };
    const ride = arriveBy9(net, [45, 9], [45.012, 9]).itineraries.find((it) => it.best)!.legs.find((l) => l.kind === 'bus');
    assert.deepEqual(ride && [ride.mode, ride.source], ['train', 'orari di Treni di Esempio']);
  });

  it('offers the walk when no bus runs that day', () => {
    const net = network({ A: [45, 9.001], B: [45, 9.008] }, []);
    const { itineraries, note } = arriveBy9(net, [45, 9], [45, 9.009]);
    assert.deepEqual(itineraries.map((it) => it.legs.map((l) => l.kind)), [['walk']]);
    assert.equal(note, undefined);
    assert.equal(arriveBy9(net, [45, 9], [45.1, 9.009]).note, 'Nessuna corsa in orario per questo giorno.');
    assert.match(arriveBy9({ ...net, validTo: '2026-05-31' }, [45, 9], [45.1, 9.009]).note!, /questo giorno\. Gli orari in uso finiscono prima di questo giorno, almeno in parte/);
  });

  it('for an interview takes only what runs by that very date, and says the timetable may be another', () => {
    const net = network({ Angolo: [45.0005, 9], Porta: [45.0615, 9] }, [['3', [['Angolo', '08:40'], ['Porta', '08:45']]]]);
    const ask = { from: { lat: 45, lon: 9, label: 'casa' }, to: { lat: 45.062, lon: 9, label: 'lavoro' }, day: 'weekday-school', time: hm('09:00'), mode: 'arrive', date: '2026-06-03' } as const;
    net.trips[0]!.validFrom = '2026-06-08';
    assert.equal(route(net, ask).itineraries.length, 1, 'a usual day: the timetable of next Monday');
    const { itineraries, note } = route(net, { ...ask, exact: true });
    assert.equal(itineraries.length, 0);
    assert.match(note!, /Quel giorno gli orari possono essere diversi da quelli in uso: guarda in Google Maps\.$/);
    assert.equal(route(net, { ...ask, date: '2026-06-08', exact: true }).itineraries.length, 1);
  });
});
