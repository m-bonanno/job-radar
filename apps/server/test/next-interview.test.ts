import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { after, beforeEach, describe, it } from 'node:test';
import type { Interview, Match, Profile, RouteResult } from '../../../shared/types.ts';
import type { InterviewInput } from '../src/db.ts';

// The next interview (#377): what is kept, when each reminder goes out, its words and buttons, and the calendar's file.
// Telegram is a fake here: fetch is replaced and nothing is sent. Invented profiles and postings only.
process.env.TZ = 'Europe/Rome';
const sent: { method: string; body: Record<string, unknown> }[] = [];
let telegramDown = false;
let tooMany = false;
let tries = 0;
let asItArrives: (() => void) | undefined;
/** What was asked to the map, and what the real one answers (2026): the place, then the parts of its address */
const mapped: string[] = [];
const MAP: Record<string, [lat: number, lon: number, address: Record<string, string>, name?: string][]> = {
  'Rho  MI ': [[45.53, 9.05, { town: 'Rho' }]],
  'Desenzano del Garda': [[45.47, 10.54, { town: 'Desenzano del Garda' }]],
  'Ponte San Giovanni': [[43.09, 12.44, { town: 'Ponte San Giovanni', city: 'Perugia' }]],
  'Forlì': [[44.22, 12.04, { city: 'Forlì' }]],
  'Viterbo': [[42.42, 12.1, { city: 'Viterbo' }]],
  'Treviglio': [[45.52, 9.59, { town: 'Treviglio' }]],
  'Torino': [[45.07, 7.68, { city: 'Torino' }]],
  'Milano': [[45.46, 9.19, { city: 'Milano' }]],
  'Monza': [[45.58, 9.27, { city: 'Monza' }]],
  'Verona': [[45.44, 10.99, { city: 'Verona' }]],
  'Mozzate': [[45.68, 8.95, { town: 'Mozzate' }]],
  'Napoli': [[40.84, 14.25, { city: 'Napoli' }]],
  'Perugia': [[43.11, 12.39, { city: 'Perugia' }]],
  'Sorrento': [[40.625, 14.374, { town: 'Sorrento' }]],
  'Montecchio': [[42.66, 12.29, { city: 'Montecchio' }]],
  'Montecchio Maggiore': [[45.5, 11.41, { town: 'Montecchio Maggiore' }]],
  'Reggio Calabria': [[38.11, 15.65, { city: 'Reggio di Calabria' }]],
  'Via dell\'Agenzia 3, Milano': [[45.46, 9.19, { road: 'Via dell\'Agenzia', city: 'Milano' }]],
  'Via Settevalli 11, 06129': [[43.1, 12.37, { road: 'Via Settevalli', city: 'Perugia', postcode: '06129' }]],
  // A street alone: the first of that name in Italy, or near but in another town
  'Via Garibaldi 5': [[45.58, 8.1, { road: 'Via Garibaldi', village: 'Ronco Biellese' }], [45.53, 9.33, { road: 'Via Giuseppe Garibaldi', town: 'Cernusco sul Naviglio' }]],
  'Via Garibaldi 5, Rho': [[45.53, 9.04, { road: 'Via Giuseppe Garibaldi', town: 'Rho' }]],
  'Via Milano 12': [[44.82, 10.33, { road: 'Via Milano', city: 'Parma' }], [45.53, 9.05, { road: 'Via Milano', town: 'Rho' }]],
  'Via San Giovanni 3': [[45.53, 9.23, { road: 'Via San Giovanni', city: 'Sesto San Giovanni' }]],
  'Via L. Da Vinci 3': [[42.35, 13.4, { road: 'Via Leonardo Da Vinci', city: 'L\'Aquila' }]],
  'Via Manzoni 5, Ponte San Giovanni': [[43.09, 12.45, { road: 'Via Alessandro Manzoni', town: 'Ponte San Giovanni', city: 'Perugia' }]],
  // Something else: a stop in the town the street is named after (XX is 20), a metro line
  'Corso Lodi 20': [[45.31, 9.5, { road: 'Via venti Settembre', city: 'Lodi', county: 'Lodi' }, 'XX Settembre 26 - Corso Roma']],
  'Corso Lodi 20, Milano': [[45.44, 9.21, { road: 'Corso Lodi', city: 'Milano', county: 'Milano' }, 'Corso Lodi']],
  'Via Garibaldi, Milano': [[45.534, 9.194, { road: 'Via Giuseppe Garibaldi', town: 'Bresso', municipality: 'Zona Omogenea Milano Nord', county: 'Milano' }]],
  'Via Garibaldi, Rho': [[45.49, 9.12, { road: 'Via Giampietrino', suburb: 'Bovisa', city: 'Milano', postcode: '20156' }, 'Linea M1 (ramo Rho Fieramilano)']],
  // A town that is also a province: the villages around it whose number is on the map, and the street without its number
  'Via Roma 12, Viterbo': [[42.418, 12.23, { road: 'Via Roma', village: 'Soriano nel Cimino', county: 'Viterbo' }, 'Biblioteca comunale']],
  'Via Roma, Viterbo': [[42.42, 12.11, { road: 'Via Roma', village: 'La Quercia', city: 'Viterbo', county: 'Viterbo' }], [42.25, 11.76, { road: 'Via Roma', town: 'Tarquinia', county: 'Viterbo' }]],
  'Via Roma 12 Bergamo': [[45.522, 9.593, { road: 'Via Roma', town: 'Treviglio', county: 'Bergamo' }]],
  'Via Roma 12 Bergamo, Treviglio': [[45.522, 9.593, { road: 'Via Roma', town: 'Treviglio', county: 'Bergamo' }]],
  'Via Roma 1, Forlì': [[44.19, 12.13, { road: 'Via Roma', town: 'Forlimpopoli', village: 'Selbagnone', county: 'Forlì-Cesena' }]],
  // Another town, with its province's or its region's name in its own
  'Via Orazio 10, Napoli': [
    [40.93, 14.21, { road: 'Via Quinto Orazio Flacco', village: 'Masseria Grande', town: 'Mugnano di Napoli', county: 'Napoli' }],
    [40.82, 14.22, { road: 'Via Orazio', suburb: 'Chiaia', city: 'Napoli', county: 'Napoli' }],
  ],
  'Via Orazio 10, Napoli, Campania': [
    [40.93, 14.19, { road: 'Via Orazio', neighbourhood: 'La Cupa', city: 'Giugliano in Campania', county: 'Napoli', state: 'Campania' }],
    [40.82, 14.22, { road: 'Via Orazio', suburb: 'Chiaia', city: 'Napoli', county: 'Napoli', state: 'Campania' }],
  ],
  'Via Roma, Lodi': [[45.3, 9.41, { road: 'Via Roma', town: 'Lodi Vecchio', county: 'Lodi' }]],
  // The floor taken for a town near there, and a street that is no staircase
  'Corso Italia 100, Sorrento': [[40.626, 14.374, { road: 'Corso Italia', suburb: 'Marina Piccola', town: 'Sorrento', county: 'Napoli' }]],
  'Corso Italia 100, piano, Sorrento': [[40.632, 14.411, { road: 'Corso Italia', suburb: 'Mortora', town: 'Piano di Sorrento', county: 'Napoli' }]],
  'Corso Italia, 10 Piano di Sorrento': [[40.631, 14.408, { road: 'Corso Italia', town: 'Piano di Sorrento', county: 'Napoli' }]],
  '20121 Milano, Piazza della Scala 5': [[45.467, 9.189, { road: 'Piazza della Scala', suburb: 'Municipio 1', city: 'Milano', postcode: '20121' }]],
  'Via dell\'Industria, Perugia': [[43.09, 12.45, { road: 'Via dell\'Industria', town: 'Ponte San Giovanni', city: 'Perugia', county: 'Perugia' }]],
  // The town by another name, cut short, or the name of a district too
  'Via Emilia 5, Reggio nell\'Emilia': [[44.7, 10.62, { road: 'Via Emilia all\'Angelo', city: 'Reggio Emilia' }]],
  'Corso Mazzini 5, Ascoli': [[42.85, 13.58, { road: 'Corso Giuseppe Mazzini', city: 'Ascoli Piceno', county: 'Ascoli Piceno' }]],
  'Via Marina 5, Reggio Calabria': [[38.11, 15.64, { road: 'Lungomare Italo Falcomatà', city: 'Reggio di Calabria', county: 'Reggio Calabria' }, 'Via Marina']],
  'Via Roma 5, San Remo': [[43.82, 7.77, { road: 'Via Roma', suburb: 'La Pigna', town: 'Sanremo', county: 'Imperia' }]],
  'Via Marconi 3, Desenzano': [[45.76, 9.8, { road: 'Via Guglielmo Marconi', village: 'Desenzano al Serio', town: 'Albino' }]],
  'Via Marconi 3, Desenzano, Desenzano del Garda': [[45.47, 10.53, { road: 'Via Guglielmo Marconi', town: 'Desenzano del Garda' }]],
  'Via Garibaldi 5, Massa': [[44.45, 11.83, { road: 'Via Giuseppe Garibaldi', town: 'Massa Lombarda', county: 'Ravenna' }]],
  'Via Marconi 12, Montecchio': [
    [44.7, 10.44, { road: 'Via Guglielmo Marconi', town: 'Montecchio Emilia', county: 'Reggio Emilia' }],
    [43.85, 12.75, { road: 'Via Guglielmo Marconi', village: 'Montecchio' }],
  ],
  'Via Marconi 12, Montecchio, Montecchio Maggiore': [[45.49, 11.43, { road: 'Via Guglielmo Marconi', village: 'Alte Ceccato', town: 'Montecchio Maggiore', county: 'Vicenza' }]],
  'Via Torino 40, Milano': [
    [45.48, 9.27, { road: 'Via Torino', suburb: 'Milano Due', village: 'Novegro', town: 'Segrate', county: 'Milano' }],
    [45.46, 9.18, { road: 'Via Torino', suburb: 'Municipio 1', city: 'Milano', county: 'Milano' }],
  ],
  'Via delle Baleniere 5, Ostia': [[41.74, 12.28, { road: 'Via delle Baleniere', town: 'Lido di Ostia', city: 'Roma', county: 'Roma' }]],
  // Other towns with a word of the one typed, or of the job's; and a quarter that every town has
  'Via Roma 5, Vittoria': [
    [44.9, 10.6, { road: 'Via Roma', village: 'Santa Vittoria', town: 'Gualtieri', county: 'Reggio Emilia' }],
    [36.95, 14.53, { road: 'Via Roma', town: 'Vittoria', county: 'Ragusa' }],
  ],
  'Piazza Dante 1, San Leo': [[43.9, 12.34, { road: 'Piazza Dante Alighieri', village: 'San Leo', county: 'Rimini' }, 'Municipio di San Leo']],
  'Piazza Dante 1, S. Leo': [[43.9, 12.34, { road: 'Piazza Dante Alighieri', village: 'San Leo', county: 'Rimini' }, 'Municipio di San Leo']],
  'Via Roma 5, Padova': [
    [45.33, 11.64, { road: 'Via Roma', village: 'Vo', county: 'Padova' }],
    [45.41, 11.88, { road: 'Via Roma', city: 'Padova', county: 'Padova' }],
  ],
  'Borgo Vercelli': [[45.36, 8.47, { village: 'Borgo Vercelli' }]],
  'Via Roma 5, Borgo Vercelli': [[45.35, 8.05, { road: 'Via Roma', village: 'Borgo d\'Ale', county: 'Vercelli' }]],
  'Nocera Superiore': [[40.74, 14.67, { town: 'Nocera Superiore' }]],
  'Via Garibaldi 5, Nocera': [
    [40.743, 14.64, { road: 'Via Giuseppe Garibaldi', quarter: 'Sant\'Anna', town: 'Nocera Inferiore', county: 'Salerno' }],
    [40.749, 14.677, { road: 'Via Giuseppe Garibaldi', village: 'Materdomini', town: 'Nocera Superiore', county: 'Salerno' }],
  ],
  'San Donato Milanese': [[45.42, 9.27, { town: 'San Donato Milanese' }]],
  'Via San Giuliano 5, San Donato Milanese': [
    [45.407, 9.286, { road: 'Via Risorgimento', village: 'Civesio', town: 'San Giuliano Milanese', county: 'Milano' }],
    [45.408, 9.27, { road: 'Via Emilia', village: 'Triulzo', town: 'San Donato Milanese', county: 'Milano' }],
  ],
  'Treviso': [[45.67, 12.25, { city: 'Treviso' }]],
  'Via Roma 5, Treviso centro': [[45.78, 12.05, { road: 'Via Roma', quarter: 'Centro', suburb: 'Guarda', city: 'Montebelluna', county: 'Treviso' }]],
  'Lodi': [[45.31, 9.5, { city: 'Lodi', county: 'Lodi' }]],
  'Brescia': [[45.54, 10.22, { city: 'Brescia', county: 'Brescia' }]],
  'Piazza della Loggia 1, Brescia': [[45.54, 10.22, { road: 'Piazza della Loggia', quarter: 'Centro Storico Nord', city: 'Brescia', county: 'Brescia' }]],
  // A province: its middle, on the Isola d'Elba, is 85 km from the chief town
  'Provincia di Livorno, Toscana': [[42.79, 10.34, { county: 'Livorno' }]],
  'Via Grande 10, Livorno': [[43.55, 10.31, { road: 'Via Grande', city: 'Livorno', county: 'Livorno' }]],
  'Provincia dell\'Aquila, Abruzzo': [[42.14, 13.61, { county: 'L\'Aquila' }]],
  'Via Garibaldi 10, l\'Aquila': [[42.35, 13.4, { road: 'Via Giuseppe Garibaldi', city: 'L\'Aquila', county: 'L\'Aquila' }]],
  // In its municipality, but 26 km from its point
  'Roma': [[41.893, 12.483, { city: 'Roma' }]],
  'Via Forni 10, Roma': [[41.737, 12.259, { road: 'Via Antonio Forni', town: 'Lido di Ostia', city: 'Roma', county: 'Roma' }]],
  // Two towns of the same name, 77 km apart: only the other one has that number on the map
  'Vigonovo  VE ': [[45.388, 12.016, { city: 'Vigonovo', county: 'Venezia' }]],
  'Via Galilei 12, Vigonovo': [[45.979, 12.537, { road: 'Via Galileo Galilei', village: 'Vigonovo', town: 'Fontanafredda', county: 'Pordenone' }]],
  'Via Galilei, Vigonovo': [[45.391, 11.993, { road: 'Via Galileo Galilei', village: 'Tombelle', city: 'Vigonovo', county: 'Venezia' }]],
  'Via Garibaldi, Montecchio': [[43.85, 12.76, { road: 'Via Giuseppe Garibaldi', village: 'Montecchio' }]],
  'Via Mazzini 7, San Donato': [[44.49, 11.37, { road: 'Via Giuseppe Mazzini', quarter: 'San Donato-San Vitale', city: 'Bologna' }]],
  'Corso Vercelli 10, Milano': [[45.47, 9.16, { road: 'Corso Vercelli', city: 'Milano' }]],
  'Corso Vercelli, Milano': [[45.47, 9.16, { road: 'Corso Vercelli', city: 'Milano' }]],
  'Corso Vercelli 10, Milano, Torino': [[45.1, 7.69, { road: 'Corso Vercelli', suburb: 'Barriera di Milano', city: 'Torino' }]],
  'Via Bologna 5, Milano': [[45.59, 8.9, { road: 'Via Bologna', suburb: 'Oltrestazione', town: 'Legnano', county: 'Milano' }]],
  'Via Bologna 5, Milano, Torino': [[45.09, 7.7, { road: 'Via Bologna', suburb: 'Barriera di Milano', city: 'Torino' }]],
  'Viale Sarca 200, Bicocca': [[45.52, 9.21, { road: 'Viale Sarca', quarter: 'Bicocca', suburb: 'Municipio 9', city: 'Milano' }]],
  'Via Garibaldi 5, San Martino': [
    [43.74, 10.41, { road: 'Via Giuseppe Garibaldi', hamlet: 'San Martino', town: 'San Giuliano Terme' }],
    [40.3, 15.05, { road: 'Via Giuseppe Garibaldi', village: 'San Martino', city: 'Laureana Cilento' }],
    [45.68, 8.96, { road: 'Via Giuseppe Garibaldi', village: 'San Martino', town: 'Mozzate' }],
  ],
  // Not a street: a place with a name
  'Ospedale San Gerardo, Monza': [[45.6, 9.26, { road: 'Via Giovanni Battista Pergolesi', suburb: 'Cazzaniga', city: 'Monza' }, 'Ospedale San Gerardo']],
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
  if (String(url).startsWith('https://nominatim.openstreetmap.org/')) {
    const q = new URL(String(url)).searchParams.get('q')!;
    mapped.push(q);
    return new Response(JSON.stringify((MAP[q] ?? []).map(([lat, lon, address, name = '']) => ({ lat: String(lat), lon: String(lon), name, display_name: q, address }))));
  }
  const m = /^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/.exec(String(url));
  tries++;
  if (!m || telegramDown) throw new Error(`no network in tests: ${String(url)}`);
  sent.push({ method: m[1]!, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
  asItArrives?.();
  if (tooMany) {
    tooMany = false;
    return new Response(JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 15 } }), { headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
// Messages go out some seconds apart (telegram.ts): not in here, where a test may change something in that pause
const realTimeout = globalThis.setTimeout;
let inThePause: (() => void) | undefined;
globalThis.setTimeout = ((fn: () => void, ms?: number) => realTimeout(() => {
  if (sent.length) inThePause?.();
  fn();
}, Math.min(ms ?? 0, 1))) as typeof setTimeout;

const db = await import('../src/db.ts');
const { saveProfile, validateProfile } = await import('../src/profiles.ts');
const { followUpDays, interviewDue, interviewInput, saveNextInterview, sendFollowUps, sendInterviewNews } = await import('../src/applications.ts');
const { noteFollowUps } = await import('../src/notifications.ts');
const { onButton, pressesToRun, runSchedules } = await import('../src/bot.ts');
const { buttonRef } = await import('../src/refs.ts');
const { interviewMessage } = await import('../src/interview.ts');
const { geocodeManual } = await import('../src/workplace.ts');
const { saveNetwork } = await import('../src/transit/timetable.ts');
const { buildApp } = await import('../src/app.ts');
const { callLink, callWords, googleCalendarUrl, interviewIcs } = await import('../../../shared/interview.ts');
const { followUpDue, SNOOZE_DAYS } = await import('../../../shared/rules.ts');
const { addClient } = await import('../src/events.ts');
db.setSetting('secret:telegram.token', '123:fake');
db.setSetting('secret:telegram.chatId', '-100123');

const app = await buildApp();
await app.ready();
after(async () => {
  await app.close();
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realTimeout;
});
beforeEach(() => {
  sent.length = 0;
  telegramDown = false;
  inThePause = undefined;
  asItArrives = undefined;
});

const call = (method: 'GET' | 'PUT' | 'POST' | 'PATCH', url: string, body?: object) => app.inject({
  method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body && { payload: body }),
});

function profile(id: string, notify: Partial<Profile['notify']> = {}): Profile {
  const p = validateProfile({
    id, name: 'Alex Prova', location: { label: 'Rho', searchWhere: 'Rho', radiusKm: 15, allowedPlaces: ['Rho'], allowRemote: false },
    tracks: [{ id: 'main', label: 'Ufficio', priority: 1, queries: ['segretario'] }], hours: ['full-time'], shiftsOk: false,
    exclude: { keywords: [] }, languages: '', notes: '', cvFiles: [], notify: { telegram: true, minScore: 60, ...notify },
  }, id);
  if (typeof p === 'string') throw new Error(p);
  p.home = { address: 'Via Inventata 1, Borgo Inventato', lat: 45.5, lon: 9.2 };
  p.has = ['haccp'];
  saveProfile(p);
  return p;
}

let serial = 0;
/** A posting of the profile, saved or applied to; its id */
function posting(profileId: string, state: 'saved' | 'applied' | 'new' = 'applied'): string {
  const { row } = db.upsertJob({
    source: 'freehire', sourceId: `i${++serial}`, title: 'SEGRETARIO/A <STUDIO>', company: 'Studio & Prova', location: 'Rho (MI)', url: `https://example.com/${serial}`,
    description: 'Serve attestato HACCP.',
  });
  db.createMatch(row.id, profileId, 'segretario', null);
  db.setUserState(row.id, profileId, state);
  return row.id;
}
const appOf = (jobId: string, profileId: string) => db.getMatch(jobId, profileId)!.application!;
const bell = (profileId: string) => db.listNotifications({ profiles: [profileId], manage: false }).items.filter((n) => n.kind === 'interview');
const texts = () => sent.filter((s) => s.method === 'sendMessage').map((s) => String(s.body.text));

/** Wednesday 9 December 2026 at 10:00 in Italy, written on the 1st */
const AT = '2026-12-09T09:00:00.000Z';
const WRITTEN = Date.parse('2026-12-01T09:00:00Z');
const next = (more: Partial<InterviewInput> = {}): InterviewInput => ({ at: AT, mode: 'place', where: '', ...more });
/** As the page gets it */
const shown = (more: Partial<Interview> = {}): Interview => ({ ...next(), zone: 'Europe/Rome', waiting: false, ...more });

describe('when to remind of an interview', () => {
  const due = (now: string, more: Partial<Parameters<typeof interviewDue>[0]> = {}) =>
    interviewDue({ ...shown(), setAt: new Date(WRITTEN).toISOString(), told: null, ...more }, new Date(now));

  it('the evening before from 18:00, two hours before, and the day after from 9', () => {
    assert.equal(due('2026-12-08T16:59:59Z'), null);
    assert.equal(due('2026-12-08T17:00:00Z'), 'eve');
    assert.equal(due('2026-12-09T07:00:00Z'), 'soon');
    assert.equal(due('2026-12-09T09:00:00Z'), null, 'started');
    assert.equal(due('2026-12-10T07:59:59Z'), null);
    assert.equal(due('2026-12-10T08:00:00Z'), 'after');
    assert.equal(due('2026-12-10T21:00:00Z'), 'after', 'in the bell also for a computer on only in the evening');
    assert.equal(due('2026-12-10T08:00:00Z', { at: '2026-12-09T14:00:00.000Z' }), 'after', 'the next day, not a day later');
  });

  it('with the computer off, when it is on again and until the next one takes its place', () => {
    assert.equal(due('2026-12-09T06:59:59Z'), 'eve');
    assert.equal(due('2026-12-09T08:59:59Z'), 'soon');
    assert.equal(due('2026-12-28T10:00:00Z'), 'after');
  });

  it('each once, and none before the last one given', () => {
    assert.equal(due('2026-12-08T17:05:00Z', { told: 'eve' }), null);
    assert.equal(due('2026-12-09T06:59:00Z', { told: 'soon' }), null);
    assert.equal(due('2026-12-09T07:05:00Z', { told: 'eve' }), 'soon');
    assert.equal(due('2026-12-09T07:05:00Z', { told: 'soon' }), null);
    assert.equal(due('2026-12-10T08:05:00Z', { told: 'after' }), null);
  });

  it('never one whose time had come before the day was written', () => {
    assert.equal(due('2026-12-08T18:00:00Z', { setAt: '2026-12-08T17:30:00.000Z' }), null);
    assert.equal(due('2026-12-09T07:00:00Z', { setAt: '2026-12-08T17:30:00.000Z' }), 'soon');
    assert.equal(due('2026-12-09T08:00:00Z', { setAt: '2026-12-09T07:30:00.000Z' }), null);
  });

  it('early in the morning too, and by the clock of the day on the ones it changes', () => {
    assert.equal(due('2026-12-09T04:29:00Z', { at: '2026-12-09T06:30:00.000Z', told: 'eve' }), null);
    assert.equal(due('2026-12-09T04:30:00Z', { at: '2026-12-09T06:30:00.000Z', told: 'eve' }), 'soon');
    // Sunday 25 October 2026 at 10:00: the evening before is still in summer time
    const october = { at: '2026-10-25T09:00:00.000Z', setAt: '2026-10-01T09:00:00.000Z' };
    assert.equal(due('2026-10-24T15:59:59Z', october), null);
    assert.equal(due('2026-10-24T16:00:00Z', october), 'eve');
    // Sunday 28 March 2027 at 10:00: the evening before still in winter time
    const march = { at: '2027-03-28T08:00:00.000Z' };
    assert.equal(due('2027-03-27T16:59:59Z', march), null);
    assert.equal(due('2027-03-27T17:00:00Z', march), 'eve');
  });

  it('nothing once the person waits for an answer', () => {
    assert.equal(due('2026-12-10T08:00:00Z', { waiting: true }), null);
  });
});

describe('the reminders', () => {
  it('on Telegram and in the bell, each once, with what to bring the first time and never the home address', async () => {
    const p = profile('ana', { brief: false });
    const job = posting('ana');
    assert.ok(saveNextInterview(job, 'ana', next({ where: 'Via dell\'Agenzia 3, Milano' }), WRITTEN));
    const eve = new Date('2026-12-08T17:03:00Z');
    assert.equal(await sendInterviewNews(p, eve), 1);
    assert.equal(await sendInterviewNews(p, eve), 0);
    const [first] = texts();
    assert.match(first!, /^🗓 <b>Colloquio domani, mercoledì 9 dicembre, alle 10:00<\/b>\nSegretario\/a &lt;studio&gt; · Studio &amp; Prova\n/);
    assert.match(first!, /Dove: Via dell'Agenzia 3, Milano · <a href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=Via\+dell/);
    assert.match(first!, /<b>Cosa portare<\/b>[\s\S]*Attestato HACCP: serve per questo lavoro/);
    assert.ok(!/Inventata|Borgo/.test(first!));
    assert.equal(await sendInterviewNews(p, new Date('2026-12-09T07:01:00Z')), 1);
    assert.match(texts()[1]!, /^🗓 <b>Colloquio oggi, mercoledì 9 dicembre, alle 10:00<\/b>/);
    assert.ok(!texts()[1]!.includes('Cosa portare'), 'said the evening before');
    assert.ok(sent.every((s) => !s.body.reply_markup), 'nothing to answer yet');
    assert.equal(await sendInterviewNews(p, new Date('2026-12-10T08:01:00Z')), 1);
    assert.match(texts()[2]!, /^🤝 <b>Com'è andato il colloquio di mercoledì 9 dicembre\?<\/b>/);
    const buttons = (sent.at(-1)!.body.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard.flat();
    assert.deepEqual(buttons.map((b) => b.callback_data.split(':')[1]), ['o', 'x', 'w']);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-11T08:01:00Z')), 0);
  });

  it('in the bell one row at a time, the last one, with the day in full: it may be read later', async () => {
    const p = profile('ivo', { telegram: false });
    const job = posting('ivo');
    saveNextInterview(job, 'ivo', next(), WRITTEN);
    const row = async (at: string) => {
      await sendInterviewNews(p, new Date(at));
      return bell('ivo').map((n) => [n.jobId, n.read, n.text]);
    };
    const said = 'Colloquio mercoledì 9 dicembre alle 10:00: Segretario/a <studio> · Studio & Prova';
    assert.deepEqual(await row('2026-12-08T17:03:00Z'), [[job, false, said]]);
    db.readNotifications({ profiles: ['ivo'], manage: false }, undefined);
    assert.deepEqual(await row('2026-12-08T17:08:00Z'), [[job, true, said]]);
    assert.deepEqual(await row('2026-12-09T07:01:00Z'), [[job, false, said]], 'to read again');
    assert.deepEqual(await row('2026-12-10T21:00:00Z'), [[job, false, 'Com\'è andato il colloquio di mercoledì 9 dicembre? Segretario/a <studio> · Studio & Prova']]);
  });

  it('how it went: at once in the bell, by day on Telegram', async () => {
    const p = profile('ezio');
    saveNextInterview(posting('ezio'), 'ezio', next(), WRITTEN);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-10T20:30:00Z')), 0);
    assert.deepEqual([bell('ezio').length, sent.length], [1, 0]);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-11T08:30:00Z')), 1);
    assert.deepEqual([bell('ezio').length, texts().length], [1, 1]);
  });

  it('the computer turned on shortly before the last one: said once', async () => {
    const p = profile('gino');
    saveNextInterview(posting('gino'), 'gino', next(), WRITTEN);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-09T06:28:00Z')), 1);
    assert.match(texts()[0]!, /oggi[\s\S]*Cosa portare/);
    // The rounds after it, five minutes apart
    for (let t = Date.parse('2026-12-09T06:33:00Z'); t < Date.parse(AT); t += 5 * 60_000) assert.equal(await sendInterviewNews(p, new Date(t)), 0);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-10T08:03:00Z')), 1);
  });

  it('with «Messaggi essenziali», nothing of what the person has', async () => {
    const p = profile('bea', { brief: true });
    saveNextInterview(posting('bea'), 'bea', next(), WRITTEN);
    await sendInterviewNews(p, new Date('2026-12-08T17:03:00Z'));
    assert.match(texts()[0]!, /Attestato HACCP, se ce l'hai/);
    assert.match(texts()[0]!, /Studio &amp; Prova · per Alex Prova\n/, 'more than one profile: a chat may be shared');
  });

  it('online or on the phone: the link to open, no way there and no papers', async () => {
    const p = profile('cara');
    saveNextInterview(posting('cara'), 'cara', next({ mode: 'online', where: 'Teams: https://teams.example.com/l/meet?a=1&b=2' }), WRITTEN);
    await sendInterviewNews(p, new Date('2026-12-08T17:03:00Z'));
    assert.match(texts()[0]!, /Dove: online · <a href="https:\/\/teams\.example\.com\/l\/meet\?a=1&amp;b=2">apri la chiamata<\/a> · Teams$/);
    saveNextInterview(posting('cara'), 'cara', next({ mode: 'phone', at: '2026-12-10T09:00:00.000Z' }), WRITTEN);
    await sendInterviewNews(p, new Date('2026-12-09T17:03:00Z'));
    assert.match(texts()[1]!, /Dove: al telefono$/);
  });

  it('one round at a time: a slow one never sends twice', async () => {
    profile('teo');
    const where = 'Via <b>Unica</b> 9 & figli';
    saveNextInterview(posting('teo'), 'teo', next({ where, at: new Date(Date.now() + 60 * 60_000).toISOString() }), Date.now() - 86_400_000);
    await Promise.all([runSchedules(), runSchedules()]);
    assert.equal(texts().filter((t) => t.includes('Via &lt;b&gt;Unica&lt;/b&gt; 9 &amp; figli')).length, 1);
  });

  it('as it is when its message leaves: not told if moved or taken away while it waited, told with a new place', async () => {
    const eve = new Date('2026-12-08T17:03:00Z');
    for (const [id, changed, told] of [
      ['pia', null, 1], ['leo', next({ at: '2026-12-10T09:00:00.000Z' }), 1], ['lea', next({ where: 'Via Nuova 5' }), 2],
    ] as const) {
      const p = profile(id);
      for (let n = 0; n < 2; n++) saveNextInterview(posting(id), id, next({ where: 'Via Vecchia 1' }), WRITTEN);
      sent.length = 0;
      let onItsWay = 0;
      inThePause = () => {
        inThePause = undefined;
        onItsWay = bell(id).length;
        saveNextInterview(db.interviewsToTell(id).find((i) => !i.interview.told)!.jobId, id, changed, eve.getTime());
      };
      assert.equal(await sendInterviewNews(p, eve), told, id);
      assert.deepEqual([onItsWay, bell(id).length], [2, told], id);
      assert.deepEqual(texts().map((text) => /Via \w+ \d/.exec(text)![0]), ['Via Vecchia 1', 'Via Nuova 5'].slice(0, told));
    }
    // Telegram asks to wait, and the place changes meanwhile
    const p = profile('max');
    const job = posting('max');
    saveNextInterview(job, 'max', next({ where: 'Via Vecchia 1' }), WRITTEN);
    sent.length = 0;
    tooMany = true;
    inThePause = () => saveNextInterview(job, 'max', next({ where: 'Via Nuova 5' }), eve.getTime());
    assert.equal(await sendInterviewNews(p, eve), 1);
    assert.match(texts().at(-1)!, /Via Nuova 5/);
  });

  it('Telegram not reached: tried again at the next round, one row in the bell; what to bring still said later', async () => {
    const p = profile('dora');
    const job = posting('dora');
    saveNextInterview(job, 'dora', next(), WRITTEN);
    telegramDown = true;
    assert.equal(await sendInterviewNews(p, new Date('2026-12-08T17:03:00Z')), 0);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-08T17:08:00Z')), 0);
    telegramDown = false;
    assert.equal(await sendInterviewNews(p, new Date('2026-12-09T07:03:00Z')), 1);
    assert.match(texts()[0]!, /oggi[\s\S]*Cosa portare/);
    assert.equal(bell('dora').length, 1);
  });

  it('without Telegram, or with follow-ups off, the bell tells them all the same', async () => {
    const p = profile('eva', { telegram: false, followUpDays: 0 });
    saveNextInterview(posting('eva'), 'eva', next(), WRITTEN);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-08T17:03:00Z')), 1);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-08T17:08:00Z')), 0);
    assert.equal(sent.length, 0);
    assert.equal(bell('eva').length, 1);
  });

  it('start again for a new day, not for a new place; none once the application moved on', async () => {
    const p = profile('fede');
    const job = posting('fede');
    saveNextInterview(job, 'fede', next(), WRITTEN);
    const eve = new Date('2026-12-08T17:03:00Z');
    await sendInterviewNews(p, eve);
    saveNextInterview(job, 'fede', next({ where: 'Via Nuova 5' }), eve.getTime());
    assert.equal(await sendInterviewNews(p, new Date('2026-12-08T17:08:00Z')), 0);
    // Online the evening before, then in person: the papers were not said yet
    const online = posting('fede');
    saveNextInterview(online, 'fede', next({ mode: 'online', at: '2026-12-09T08:00:00.000Z' }), WRITTEN);
    await sendInterviewNews(p, eve);
    saveNextInterview(online, 'fede', next({ at: '2026-12-09T08:00:00.000Z' }), eve.getTime());
    assert.equal(await sendInterviewNews(p, new Date('2026-12-08T17:08:00Z')), 0);
    assert.equal(await sendInterviewNews(p, new Date('2026-12-09T06:03:00Z')), 1);
    assert.match(texts().at(-1)!, /Cosa portare/);
    db.setAppStage(online, 'fede', 'no');
    saveNextInterview(job, 'fede', next({ at: '2026-12-11T09:00:00.000Z' }), eve.getTime());
    assert.equal(await sendInterviewNews(p, new Date('2026-12-09T07:03:00Z')), 0, 'the old day');
    assert.equal(await sendInterviewNews(p, new Date('2026-12-10T17:03:00Z')), 1);
    db.setAppStage(job, 'fede', 'no');
    assert.equal(await sendInterviewNews(p, new Date('2026-12-11T07:03:00Z')), 0);
    assert.equal(appOf(job, 'fede').interview?.at, '2026-12-11T09:00:00.000Z', 'kept');
    db.setAppStage(job, 'fede', 'interview');
    db.setUserState(job, 'fede', 'saved');
    assert.equal(await sendInterviewNews(p, new Date('2026-12-11T07:03:00Z')), 0, 'put back in Salvati');
  });

  it('go from the bell with the day they were about, not when only its place changes', async () => {
    const p = profile('ugo', { telegram: false });
    const job = posting('ugo');
    const eve = new Date('2026-12-08T17:03:00Z');
    saveNextInterview(job, 'ugo', next(), WRITTEN);
    await sendInterviewNews(p, eve);
    saveNextInterview(job, 'ugo', next({ where: 'Via Nuova 5' }), eve.getTime());
    assert.equal(bell('ugo').length, 1);
    saveNextInterview(job, 'ugo', next({ at: '2026-12-11T09:00:00.000Z' }), eve.getTime());
    assert.equal(bell('ugo').length, 0);
    // Put back as it was: told again
    saveNextInterview(job, 'ugo', next(), WRITTEN);
    await sendInterviewNews(p, eve);
    assert.equal(bell('ugo').length, 1);
    saveNextInterview(job, 'ugo', null, eve.getTime());
    assert.equal(bell('ugo').length, 0);
    assert.equal(appOf(job, 'ugo').notes, '', 'called off before its day: nothing to note');
  });
});

describe('what is kept of an interview', () => {
  it('a saved posting becomes an application; one still to decide on stays there', () => {
    profile('gaia');
    const job = posting('gaia', 'saved');
    assert.ok(saveNextInterview(job, 'gaia', next({ mode: 'phone' }), WRITTEN));
    const m = db.getMatch(job, 'gaia')!;
    assert.equal(m.userState, 'applied');
    db.setApplication(job, 'gaia', { at: '2026-11-20T08:00:00.000Z', stage: 'sent', notes: '' });
    saveNextInterview(job, 'gaia', next({ mode: 'phone' }), WRITTEN);
    assert.equal(appOf(job, 'gaia').at, '2026-11-20T08:00:00.000Z', 'the day it was sent stays');
    assert.equal(m.application?.stage, 'interview');
    assert.deepEqual(m.application?.interview, shown({ mode: 'phone' }));
    assert.equal(saveNextInterview(posting('gaia', 'new'), 'gaia', next(), WRITTEN), false);
  });

  it('one past goes in the notes when the next is fixed, not when its day is only put right', () => {
    profile('iris');
    const job = posting('iris');
    db.setApplication(job, 'iris', { at: new Date(WRITTEN).toISOString(), stage: 'sent', notes: 'Chiedere del turno' });
    saveNextInterview(job, 'iris', next({ mode: 'online' }), WRITTEN);
    const later = Date.parse('2026-12-12T09:00:00Z');
    saveNextInterview(job, 'iris', next({ mode: 'online', at: '2026-12-08T09:00:00.000Z' }), later);
    assert.equal(appOf(job, 'iris').notes, 'Chiedere del turno');
    saveNextInterview(job, 'iris', next({ at: '2026-12-16T09:00:00.000Z' }), later);
    assert.equal(appOf(job, 'iris').notes, 'Chiedere del turno\nColloquio: martedì 8 dicembre alle 10:00, online.');
    // A second one, written after it took place too
    db.setApplication(job, 'iris', { at: new Date(WRITTEN).toISOString(), stage: 'interview', notes: '' });
    saveNextInterview(job, 'iris', next({ at: '2026-12-17T09:00:00.000Z' }), Date.parse('2026-12-18T09:00:00Z'));
    assert.equal(appOf(job, 'iris').notes, 'Colloquio: mercoledì 16 dicembre alle 10:00, di persona.');
    // Too long a note stays as it was
    db.setApplication(job, 'iris', { at: new Date(WRITTEN).toISOString(), stage: 'interview', notes: 'x'.repeat(3990) });
    saveNextInterview(job, 'iris', next({ at: '2026-12-23T09:00:00.000Z' }), Date.parse('2026-12-18T09:00:00Z'));
    assert.equal(appOf(job, 'iris').notes.length, 3990);
  });

  it('refuses what is not a day, a way or a place, and keeps the place on one line', () => {
    const input = (body: object) => interviewInput({ at: '2026-12-09T10:00', mode: 'place', ...body }, WRITTEN);
    // A moment with its zone would be somebody else's clock; the days no month has roll over
    for (const at of ['domani', AT, '2026-12-09', '2026-12-09T25:00', '2026-02-31T10:00', '2028-01-01T09:00', 5]) {
      assert.match(String(input({ at })), /Scrivi giorno e ora/, String(at));
    }
    assert.match(String(input({ at: '2026-01-09T10:00' })), /controlla l'anno/);
    assert.match(String(input({ mode: 'zoom' })), /come si fa/);
    // A whole Teams invitation, with Outlook's own addresses, is about 1400
    assert.equal((input({ mode: 'online', where: 'x'.repeat(2000) }) as InterviewInput).where.length, 2000);
    assert.match(String(input({ mode: 'online', where: 'x'.repeat(2001) })), /troppo lungo/);
    assert.equal(input({ at: '' }), null);
    assert.deepEqual(input({ where: ' Via Prova 1\r\n\u202eATTENDEE:x ' }), next({ where: 'Via Prova 1 ATTENDEE:x' }));
    assert.deepEqual(input({ mode: 'phone', where: 'Via Prova 1' }), next({ mode: 'phone' }));
    assert.equal((input({ mode: 'online', where: 'https://zoom.us/j/123\u200b456' }) as InterviewInput).where, 'https://zoom.us/j/123456', 'a link stays whole');
  });

  it('takes the time as this computer\'s, whatever the browser\'s and on the days the clock changes', () => {
    const at = (typed: string) => (interviewInput({ at: typed, mode: 'phone' }, Date.parse(`${typed.slice(0, 10)}T00:00:00Z`)) as InterviewInput).at;
    assert.equal(at('2026-07-09T10:00'), '2026-07-09T08:00:00.000Z');
    assert.equal(at('2027-03-28T10:30'), '2027-03-28T08:30:00.000Z');
    assert.equal(at('2026-10-25T00:15'), '2026-10-24T22:15:00.000Z');
    assert.equal(at('2026-10-25T01:15'), '2026-10-24T23:15:00.000Z');
  });
});

describe('«Colloquio fissato» on Telegram asks when', () => {
  /** Tuesday 1 December at 10:00 in Italy */
  const NOW = WRITTEN;
  type Button = { text: string; callback_data: string };
  const last = (method: string) => sent.findLast((s) => s.method === method)?.body;
  const buttons = (method: string) => (last(method)?.reply_markup as { inline_keyboard: Button[][] } | undefined)?.inline_keyboard.flat() ?? [];
  const press = async (data: string, now = NOW, messageId = 7, chat = -100123) => {
    sent.length = 0;
    await onButton({ id: 'q', data, message: { message_id: messageId, chat: { id: chat } } }, now);
    return String(last('answerCallbackQuery')?.text);
  };
  const fixedOn = (jobId: string, profileId: string, now = NOW, chat?: number) => press(`jr:c:${buttonRef(jobId, profileId)}`, now, 7, chat);
  /** Presses a button of the question, as it is written now */
  const choose = (text: string, now = NOW, chat?: number) => {
    const found = [...buttons('editMessageText'), ...buttons('sendMessage')].find((b) => b.text === text);
    assert.ok(found, `«${text}» is offered`);
    return press(found.callback_data, now, 8, chat);
  };
  const edited = () => String(last('editMessageText')?.text);

  it('the day, the time, and how it is held, in one message', async () => {
    profile('tea');
    const job = posting('tea');
    assert.match(await fixedOn(job, 'tea'), /in bocca al lupo/);
    assert.equal(appOf(job, 'tea').stage, 'interview');
    assert.deepEqual(last('editMessageReplyMarkup'), { chat_id: '-100123', message_id: 7, reply_markup: { inline_keyboard: [] } }, 'the reminder is answered');
    assert.match(String(last('sendMessage')?.text), /Che giorno è il colloquio\?<\/b>\nSegretario\/a &lt;studio&gt; · Studio &amp; Prova/i);
    const days = buttons('sendMessage');
    assert.deepEqual(days.map((b) => b.text).filter((_, i) => [0, 1, 2, 13].includes(i)), ['mar 1 dic', 'mer 2 dic', 'gio 3 dic', 'lun 14 dic']);
    assert.equal(days.length, 14);

    await choose('mer 9 dic');
    assert.match(edited(), /A che ora, mercoledì 9 dicembre\?/);
    const times = buttons('editMessageText').map((b) => b.text);
    assert.deepEqual([times[0], times[1], times.at(-2), times.length], ['08:00', '08:30', '19:30', 25]);
    for (const b of [...days, ...buttons('editMessageText')]) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);

    assert.equal(await choose('10:00'), 'Salvato');
    assert.deepEqual(appOf(job, 'tea').interview, shown());
    assert.match(edited(), /Colloquio mercoledì 9 dicembre alle 10:00<\/b>, di persona\.\n.+\nTe lo ricordo la sera prima e 2 ore prima, se Job Radar è acceso\. Il posto/);
    assert.equal(last('editMessageText')?.message_id, 8);

    await choose('💻 È online');
    assert.deepEqual(appOf(job, 'tea').interview, shown({ mode: 'online' }));
    assert.match(edited(), /, online\.\n.+ Il link lo scrivi in Job Radar/s);
    await choose('📞 È al telefono');
    assert.deepEqual(appOf(job, 'tea').interview, shown({ mode: 'phone' }));
    await choose('🏢 È di persona');
    assert.deepEqual(appOf(job, 'tea').interview, shown());
  });

  it('its link or place, written in the app, stays with another way or day, not with another interview', async () => {
    profile('ivo');
    const job = posting('ivo');
    await fixedOn(job, 'ivo');
    await choose('mer 9 dic');
    await choose('10:00');
    const phone = buttons('editMessageText').find((b) => b.text === '📞 È al telefono')!.callback_data;
    const call = { mode: 'online', where: 'https://meet.example.com/abc' } as const;
    saveNextInterview(job, 'ivo', next(call), NOW);
    assert.match(await press(phone, NOW, 8), /già scritti/);
    assert.deepEqual(appOf(job, 'ivo').interview, shown(call));
    assert.deepEqual(buttons('editMessageText').map((b) => b.text), ['✏️ Cambia giorno e ora']);
    await choose('✏️ Cambia giorno e ora');
    assert.match(edited(), /Resta segnato mercoledì 9 dicembre alle 10:00, finché/);
    await choose('mer 2 dic');
    await choose('15:30');
    assert.deepEqual(appOf(job, 'ivo').interview, shown({ ...call, at: '2026-12-02T14:30:00.000Z' }));
    assert.doesNotMatch(edited(), /Il link/);
    const later = Date.parse('2026-12-03T09:00:00Z');
    await fixedOn(job, 'ivo', later);
    await choose('mer 9 dic', later);
    await choose('10:00', later);
    assert.deepEqual(appOf(job, 'ivo').interview, shown());
    assert.equal(appOf(job, 'ivo').notes, 'Colloquio: mercoledì 2 dicembre alle 15:30, online.');
    // How it is held, said before it started and read later: the same interview
    await press(phone, Date.parse('2026-12-09T09:10:00Z'), 8);
    assert.deepEqual(appOf(job, 'ivo').interview, shown({ mode: 'phone' }));
    // On the way out, less than an hour after its start: another one already
    saveNextInterview(job, 'ivo', next({ where: 'Via Prova 1' }), later);
    const out = Date.parse('2026-12-09T09:40:00Z');
    await fixedOn(job, 'ivo', out);
    assert.doesNotMatch(String(last('sendMessage')?.text), /Resta segnato/);
    await choose('mer 16 dic', out);
    await choose('10:00', out);
    assert.deepEqual(appOf(job, 'ivo').interview, shown({ at: '2026-12-16T09:00:00.000Z' }));
    assert.match(appOf(job, 'ivo').notes, /\nColloquio: mercoledì 9 dicembre alle 10:00, di persona\.$/);
  });

  it('in the profile\'s own chat; no reminder promised that will not come', async () => {
    profile('ines', { chatId: '55512345' });
    const job = posting('ines');
    await fixedOn(job, 'ines', NOW, 55512345);
    assert.equal(last('sendMessage')?.chat_id, '55512345');
    await choose('mar 1 dic', NOW, 55512345);
    await choose('11:30', NOW, 55512345);
    assert.equal(last('editMessageText')?.chat_id, '55512345');
    assert.doesNotMatch(edited(), /Te lo ricordo/);
    // Its alerts turned off, under an old message
    profile('ugo', { telegram: false });
    const old = posting('ugo');
    await fixedOn(old, 'ugo');
    await choose('mer 9 dic');
    await choose('10:00');
    assert.doesNotMatch(edited(), /Te lo ricordo/);
  });

  it('nothing in the past: today only the hours to come, and an old button asks again', async () => {
    profile('gea');
    const job = posting('gea');
    await fixedOn(job, 'gea');
    await choose('mar 1 dic');
    assert.equal(buttons('editMessageText')[0]?.text, '10:30');
    assert.match(await choose('10:30', NOW + 60 * 60_000), /ora è passata/);
    assert.equal(appOf(job, 'gea').interview, null);
    assert.match(edited(), /Che giorno/);
    assert.match(await choose('mar 1 dic', NOW + 86_400_000), /giorno è passato/);
    // In the evening today has no hours left
    const evening = posting('gea');
    await fixedOn(evening, 'gea', Date.parse('2026-12-01T19:00:00Z'));
    assert.equal(buttons('sendMessage')[0]?.text, 'mer 2 dic');
  });

  it('nothing for an application gone on, nor for what no button says', async () => {
    profile('ada');
    const job = posting('ada');
    const ref = buttonRef(job, 'ada');
    await fixedOn(job, 'ada');
    db.setAppStage(job, 'ada', 'no');
    assert.match(await choose('mer 2 dic'), /andata avanti nel frattempo/);
    assert.deepEqual(last('editMessageReplyMarkup')?.reply_markup, { inline_keyboard: [] });
    db.setAppStage(job, 'ada', 'interview');
    db.setUserState(job, 'ada', 'hidden');
    assert.match(await press(`jr:t:${ref}:2026-12-09T10:00`), /non è più tra le candidature/);
    db.setUserState(job, 'ada', 'applied');
    assert.match(await press(`jr:t:${ref}:2026-99-99T99:99`), /ora è passata/);
    assert.equal(await press(`jr:t:${ref}:tomorrow`), 'Pulsante non riconosciuto');
    assert.equal(appOf(job, 'ada').interview, null);
  });

  it('also under the posting applied to, whose buttons stay; a day already fixed is not asked again', async () => {
    profile('noa');
    const job = posting('noa');
    db.markNotified(job, 'noa', 7, true);
    const own = async () => {
      const said = await fixedOn(job, 'noa');
      assert.deepEqual(buttons('editMessageReplyMarkup').slice(0, 2).map((b) => b.text), ['✅ Candidatura inviata', '🤝 Colloquio fissato']);
      return said;
    };
    assert.match(await own(), /Che giorno è\?/);
    assert.equal(texts().length, 1);
    saveNextInterview(job, 'noa', next(), NOW);
    assert.equal(await own(), 'Colloquio già segnato: mercoledì 9 dicembre alle 10:00');
    assert.equal(texts().length, 0);
    assert.equal(appOf(job, 'noa').interview?.at, AT);
  });

  it('takes nothing back: an interview without its answer yet, an offer, a posting no longer applied to', async () => {
    profile('sara');
    const job = posting('sara');
    const later = Date.parse('2026-12-10T09:00:00Z');
    saveNextInterview(job, 'sara', next(), WRITTEN);
    db.waitAfterInterview(job, 'sara', 7);
    const waiting = appOf(job, 'sara');
    assert.ok(waiting.interview?.waiting && waiting.remindAfter);
    assert.match(await fixedOn(job, 'sara', later), /Che giorno è\?/);
    assert.deepEqual(appOf(job, 'sara'), waiting);
    db.setAppStage(job, 'sara', 'offer');
    assert.match(await fixedOn(job, 'sara', later), /andata avanti nel frattempo/);
    assert.match(await press(`jr:l:${buttonRef(job, 'sara')}`, later), /andata avanti nel frattempo/, 'no reminder promised that will not come');
    assert.deepEqual([appOf(job, 'sara').stage, texts().length], ['offer', 0]);
    db.setUserState(job, 'sara', 'saved');
    for (const button of ['r', 'c', 'x', 'o', 'w', 'l']) {
      assert.equal(await press(`jr:${button}:${buttonRef(job, 'sara')}`, later), 'Questo annuncio non è più tra le candidature', button);
      assert.deepEqual([db.getMatch(job, 'sara')!.userState, texts().length], ['saved', 0], button);
    }
  });

  it('with the computer off, a button pressed again counts once, and of a reminder\'s answers the last', () => {
    /** «4 5@8 5@8/9»: the buttons in the order they were pressed, each under its message and in its chat */
    const run = (pressed: string) => pressesToRun(pressed.split(' ').map((id) => {
      const [, action, message = 7, chat = 1] = /^(\w)(?:@(\d+))?(?:\/(\d+))?$/.exec(id)!;
      return { id, data: `jr:${action}:12:ab12cd`, message: { message_id: Number(message), chat: { id: Number(chat) } } };
    })).map((q) => q.id).join(' ');
    assert.deepEqual(['c c', 'x w', 'x l', 'c x c', 'r c x'].map(run), ['c', 'w', 'l', 'c', 'x']);
    // Stars and the state of a posting: each change of mind in its order, whatever else is pressed there
    assert.deepEqual(['4 4', '4 5 4', '4 c 4', '4 s 4', 's h'].map(run), ['4', '4 5 4', 'c 4', 's 4', 's h']);
    assert.deepEqual(['x x@8', 'x x/2'].map(run), ['x x@8', 'x x/2'], 'each message, and each chat, on its own');
    assert.equal(pressesToRun([{ id: 'q' }]).length, 1, 'one that says nothing gets its answer too');
  });
});

describe('«Aspetto risposta» and the other answers', () => {
  const day = 86_400_000;
  const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
  /** As the page writes it, by the clock of this computer */
  const typed = (at: string) => new Date(at).toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T');
  const press = async (action: string, jobId: string, profileId: string) => {
    sent.length = 0;
    await onButton({ id: 'q', data: `jr:${action}:${buttonRef(jobId, profileId)}`, message: { message_id: 7, chat: { id: -100123 } } });
    return String(sent.find((s) => s.method === 'answerCallbackQuery')?.body.text);
  };

  it('waiting: a nudge after the profile\'s days, on the page, in the bell and on Telegram', async () => {
    const p = profile('lia', { followUpDays: 7 });
    const job = posting('lia');
    saveNextInterview(job, 'lia', next({ at: ago(1) }));
    assert.match(await press('w', job, 'lia'), /aspetti una risposta/);
    assert.deepEqual(sent.at(-1)!.body.reply_markup, { inline_keyboard: [] }, 'answered: the buttons go');
    const { interview, remindAfter } = appOf(job, 'lia');
    assert.equal(interview?.waiting, true);
    assert.equal(Math.round((Date.parse(remindAfter!) - Date.now()) / day), 7);
    assert.equal(followUpDue(appOf(job, 'lia'), 7), null);
    assert.equal(followUpDue(appOf(job, 'lia'), 7, Date.now() + 7 * day + 60_000), 8);
    assert.equal(noteFollowUps(p), 0);
    // A week later
    db.db.prepare('UPDATE matches SET app_remind_after = ? WHERE job_id = ? AND profile_id = ?').run(ago(1), job, 'lia');
    sent.length = 0;
    // By day, whatever the hour of the test
    assert.equal(await sendFollowUps(p, new Date(new Date().setHours(12, 0, 0, 0))), 1);
    assert.match(texts()[0]!, /Nessuna risposta dopo il colloquio di \d giorn/);
    const { inline_keyboard } = sent[0]!.body.reply_markup as { inline_keyboard: { text: string }[][] };
    assert.deepEqual(inline_keyboard[0]!.map((b) => b.text), ['🎉 Proposta di lavoro']);
    const [row] = db.listNotifications({ profiles: ['lia'], manage: false }).items;
    assert.match(row!.text, /^Nessuna risposta dopo il colloquio di/);
    assert.equal(followUpDays(p), 7);
  });

  it('put off, on Telegram or on the page: told to the open pages, and not again before its day', async () => {
    const p = profile('ines', { followUpDays: 7 });
    const [first, second, third] = [posting('ines'), posting('ines'), posting('ines')] as const;
    for (const [n, job] of [first, second, third].entries()) db.db.prepare('UPDATE matches SET applied_at = ? WHERE job_id = ? AND profile_id = ?').run(ago(10 - n), job, 'ines');
    const inDays = (job: string) => Math.round((Date.parse(appOf(job, 'ines').remindAfter ?? '') - Date.now()) / day);
    const noon = new Date(new Date().setHours(12, 0, 0, 0));
    // Telegram can't be reached: the other two not tried in vain
    telegramDown = true;
    tries = 0;
    assert.deepEqual([await sendFollowUps(p, noon), tries], [0, 1]);
    telegramDown = false;
    // The second while the message of the first leaves, the third as its own arrives
    sent.length = 0;
    asItArrives = () => {
      if (sent.length === 2) db.putOffFollowUp(third, 'ines', SNOOZE_DAYS);
    };
    inThePause = () => {
      inThePause = undefined;
      db.putOffFollowUp(second, 'ines', SNOOZE_DAYS);
    };
    assert.equal(await sendFollowUps(p, noon), 2, 'the first and the third');
    assert.deepEqual([texts().length, inDays(second), inDays(third)], [2, SNOOZE_DAYS, SNOOZE_DAYS]);
    asItArrives = undefined;
    const events: string[] = [];
    let close = () => {};
    addClient({ writeHead() {}, write: (s: string) => events.push(s), on: (_: string, stop: () => void) => { close = stop; } } as unknown as ServerResponse);
    assert.match(await press('l', first, 'ines'), /te lo ricordo tra 4 giorni/);
    close();
    assert.equal(inDays(first), SNOOZE_DAYS);
    assert.ok(events.some((e) => e.startsWith('event: match\n') && e.includes(first)));
    assert.equal(await sendFollowUps(p, noon), 0);
  });

  it('answered on Telegram or on the page, or put away, it leaves the bell; its notes saved, it stays', async () => {
    const p = profile('rosa', { telegram: false });
    const asked = async () => {
      const job = posting('rosa');
      saveNextInterview(job, 'rosa', next(), WRITTEN);
      await sendInterviewNews(p, new Date('2026-12-10T08:03:00Z'));
      assert.equal(bell('rosa').length, 1);
      return { job, url: `/api/matches/rosa/${encodeURIComponent(job)}` };
    };
    for (const button of ['o', 'x', 'w']) {
      await press(button, (await asked()).job, 'rosa');
      assert.equal(bell('rosa').length, 0, button);
    }
    const put = (url: string, stage: string) => call('PUT', `${url}/application`, { at: ago(30), stage, notes: 'Chiedere del turno' });
    for (const answer of [
      (url: string) => put(url, 'no'),
      (url: string) => call('POST', `${url}/follow-up`, { action: 'waiting' }),
      (url: string) => call('PATCH', url, { userState: 'hidden' }),
    ]) {
      const { url } = await asked();
      assert.equal((await put(url, 'interview')).statusCode, 200);
      assert.equal(bell('rosa').length, 1);
      assert.equal((await answer(url)).statusCode, 200);
      assert.equal(bell('rosa').length, 0, String(answer));
    }
  });

  it('an old question never stops the reminders of a new day', async () => {
    profile('mia');
    const job = posting('mia');
    saveNextInterview(job, 'mia', next({ at: new Date(Date.now() + 3 * day).toISOString() }));
    for (const button of ['w', 'r']) assert.match(await press(button, job, 'mia'), /andata avanti nel frattempo/);
    assert.equal(appOf(job, 'mia').interview?.waiting, false);
    assert.equal(appOf(job, 'mia').stage, 'interview');
  });

  it('called for an interview again: the one before goes to the notes, and nothing is asked of it', async () => {
    const p = profile('zoe');
    const line = /^Colloquio: .+, di persona\.$/;
    for (const again of ['page', 'telegram'] as const) {
      const job = posting('zoe');
      saveNextInterview(job, 'zoe', next({ at: ago(3) }));
      const url = `/api/matches/zoe/${encodeURIComponent(job)}/application`;
      const put = async (stage: string) =>
        (await call('PUT', url, { at: ago(9), stage, notes: appOf(job, 'zoe').notes })).json() as Match;
      assert.equal((await put('interview')).application?.interview?.waiting, false, 'its notes or date saved: the same one');
      await put('no');
      if (again === 'page') await put('interview');
      else await press('c', job, 'zoe');
      const { stage, interview, notes } = appOf(job, 'zoe');
      assert.deepEqual([stage, interview], ['interview', null]);
      assert.match(notes, line);
    }
    sent.length = 0;
    assert.equal(await sendInterviewNews(p, new Date(new Date().setHours(12, 0, 0, 0))), 0);
    // One still to come stays, with its reminders
    const job = posting('zoe');
    const at = new Date(Date.now() + 3 * day).toISOString();
    saveNextInterview(job, 'zoe', next({ at }));
    db.setAppStage(job, 'zoe', 'reply');
    await press('c', job, 'zoe');
    assert.equal(appOf(job, 'zoe').interview?.at, at);
  });

  it('counted among those waiting for an answer, and no longer the next one in «Manda su Telegram»', async () => {
    const p = profile('vera');
    const job = posting('vera');
    const waiting = () => db.weekStats('vera', ago(7), 60, 45).waiting;
    saveNextInterview(job, 'vera', next({ mode: 'online', at: new Date(Date.now() + day).toISOString() }));
    const call = interviewMessage(db.getMatch(job, 'vera')!, p);
    assert.ok(/Quando: .+\nDove: online/.test(call) && !call.includes('Cosa portare'), call);
    assert.equal(waiting(), 0);
    saveNextInterview(job, 'vera', next({ mode: 'online', at: ago(1) }));
    const html = interviewMessage(db.getMatch(job, 'vera')!, p);
    assert.ok(!html.includes('Quando:') && html.includes('Cosa portare'), html);
    await press('w', job, 'vera');
    assert.equal(waiting(), 1);
  });

  it('a job offered, or not: the stage of the application', async () => {
    profile('nina');
    const job = posting('nina');
    saveNextInterview(job, 'nina', next({ at: ago(1) }));
    assert.match(await press('o', job, 'nina'), /proposta di lavoro/);
    assert.equal(appOf(job, 'nina').stage, 'offer');
    assert.match(await press('x', job, 'nina'), /non è andata/);
    assert.equal(appOf(job, 'nina').stage, 'no');
  });

  it('the page asks the same of the server', async () => {
    profile('olga');
    const job = posting('olga', 'saved');
    const url = `/api/matches/olga/${encodeURIComponent(job)}`;
    assert.equal((await call('PUT', `${url}/application/interview`, { at: 'x', mode: 'place' })).statusCode, 400);
    const saved = await call('PUT', `${url}/application/interview`, { at: typed(ago(1)), mode: 'place', where: 'Via Prova 1' });
    assert.equal(saved.statusCode, 200);
    assert.equal((saved.json() as Match).userState, 'applied');
    const waiting = (await call('POST', `${url}/follow-up`, { action: 'waiting' })).json() as Match;
    assert.equal(waiting.application?.interview?.waiting, true);
    const none = (await call('PUT', `${url}/application/interview`, { at: '' })).json() as Match;
    assert.deepEqual([none.application?.stage, none.application?.interview], ['interview', null]);
    assert.equal((await call('GET', `/api/interview.ics?profile=olga&job=${encodeURIComponent(job)}`)).statusCode, 404);
    assert.equal((await call('PUT', '/api/matches/olga/none/application/interview', { at: typed(ago(1)), mode: 'phone' })).statusCode, 404);
  });
});

describe('an interview somewhere else', () => {
  it('its trip goes there, its address asked to the map once and gone with the profile; the posting\'s place stays', async () => {
    profile('rita');
    const job = posting('rita');
    const url = `/api/route?profile=rita&job=${encodeURIComponent(job)}&day=saturday&start=09:50&end=11:00&interview=1`;
    const where = 'Via dell\'Agenzia 3, Milano';
    saveNextInterview(job, 'rita', next({ where }), WRITTEN);
    for (let i = 0; i < 2; i++) {
      const { workplace } = (await call('GET', url)).json() as RouteResult;
      assert.deepEqual([workplace?.address, workplace?.source, workplace?.lat], [where, 'manual', 45.46]);
    }
    assert.deepEqual(mapped.filter((q) => q.includes('Agenzia')), [where]);
    assert.deepEqual(db.getMatch(job, 'rita')!.application!.interview, shown({ where }), 'the page sees no point');
    assert.equal(db.getMatch(job, 'rita')!.distanceKm, null);
    // Another day keeps the point, another address doesn't
    saveNextInterview(job, 'rita', next({ where, at: '2026-12-10T09:00:00.000Z' }), WRITTEN);
    assert.ok(db.storedInterview(job, 'rita')?.point);
    saveNextInterview(job, 'rita', next({ where: 'Via Garibaldi, Rho' }), WRITTEN);
    assert.equal(db.storedInterview(job, 'rita')?.point, undefined);
    const lost = (await call('GET', url)).json() as RouteResult;
    assert.equal(lost.workplace, null);
    assert.match(lost.outboundNote!, /Non trovo «Via Garibaldi, Rho» sulla mappa/);
    const tables = (db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const t of tables.filter((name) => name !== 'matches')) assert.ok(!JSON.stringify(db.db.prepare(`SELECT * FROM ${t}`).all()).includes('Agenzia'), t);
  });

  it('its trip has only the buses that run by its day', async () => {
    profile('nora');
    const job = posting('nora');
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    saveNetwork({
      trips: [{
        id: 't', line: '1', route: '', dayType: 'feriale', days: ['S6'], validFrom: inDays(2).slice(0, 10), validUntil: inDays(7).slice(0, 10),
        stops: [{ stop: 'Casa', time: 9 * 60 }, { stop: 'Agenzia', time: 9 * 60 + 30 }], source: { file: 'test', page: 0, block: 0, column: 0 },
      }],
      stops: { Casa: { lat: 45.5, lon: 9.2, source: 'gtfs', approximate: false }, Agenzia: { lat: 45.46, lon: 9.19, source: 'gtfs', approximate: false } },
      sources: ['test'], validFrom: inDays(-7).slice(0, 10), validTo: inDays(7).slice(0, 10),
    });
    const ways = async (days: number) => {
      saveNextInterview(job, 'nora', next({ where: 'Via dell\'Agenzia 3, Milano', at: inDays(days) }));
      return ((await call('GET', `/api/route?profile=nora&job=${encodeURIComponent(job)}&day=saturday&start=09:50&end=11:00&interview=1`)).json() as RouteResult).outbound.length;
    };
    assert.deepEqual([await ways(0), await ways(3), await ways(14)], [0, 1, 0]);
  });
});

describe('an address typed by hand, on the map', () => {
  it('is in the town it names, else in the posting\'s: never the first street of that name, nor something else', async () => {
    const p = profile('sara');
    for (const [address, location, lat] of [
      ['Via Garibaldi 5', 'Rho (MI)', 45.53], ['Via Garibaldi 5', null, undefined], ['Via Garibaldi, Rho', 'Rho (MI)', undefined],
      ['Corso Lodi 20', 'Milano', 45.44], ['Via Milano 12', null, undefined], ['Via San Giovanni 3', null, undefined], ['Via L. Da Vinci 3', null, undefined],
      ['Via Manzoni 5', 'Ponte San Giovanni', 43.09], ['Via Settevalli 11, 06129', 'Rho (MI)', 43.1],
      ['Via Roma 12, Viterbo', 'Viterbo', 42.42], ['Via Roma 12, Viterbo', 'Rho (MI)', 42.42], ['Via Roma 12 Bergamo', 'Treviglio', undefined],
      ['Via Roma n° 12, Viterbo', 'Viterbo', 42.42], ['Via Roma 12-14, Viterbo', 'Viterbo', 42.42],
      ['Corso Mazzini 5, Ascoli', 'Rho (MI)', 42.85], ['Via Marina 5, Reggio Calabria', 'Reggio Calabria', 38.11],
      ['Via Roma 1', 'Forlì', undefined], ['Via Emilia 5, Reggio nell\'Emilia', 'Rho (MI)', 44.7], ['Via Roma 5, San Remo', 'Rho (MI)', 43.82],
      ['Via Marconi 3, Desenzano', 'Desenzano del Garda', 45.47], ['Via Marconi 3, Desenzano', 'Rho (MI)', undefined],
      ['Via Orazio 10, Napoli', 'Napoli', 40.82], ['Via Orazio 10', 'Napoli', 40.82], ['Via dell\'Industria snc', 'Perugia', 43.09],
      ['Via dell\'Industria snc, Perugia', 'Perugia', 43.09], ['Via Garibaldi 5, Massa', 'Rho (MI)', undefined],
      ['Via Torino 40, Milano', 'Milano · Ibrido', 45.46], ['Via Torino 40, Milano', 'Rho (MI)', 45.46], ['Via Grande 10', 'Provincia di Livorno, Toscana', 43.55],
      ['Via Garibaldi 10', 'Provincia dell\'Aquila, Abruzzo', 42.35],
      ['Via Galilei 12', 'Vigonovo (VE)', 45.391], ['Via Forni 10', 'Roma', 41.737],
      ['Via Marconi 12, Montecchio', 'Montecchio Maggiore', 45.49], ['Via Garibaldi 3, Montecchio', 'Montecchio Maggiore', undefined],
      ['Via Mazzini 7, San Donato', 'Rho (MI)', undefined], ['Corso Vercelli 10, Milano', 'Torino', 45.47],
      ['Via Bologna 5, Milano', 'Torino', undefined], ['Via Garibaldi, Milano', 'Milano', undefined], ['Viale Sarca 200, Bicocca', 'Milano', 45.52],
      ['Viale Sarca 200, Bicocca', 'Torino', undefined], ['Via Garibaldi 5, San Martino', 'Mozzate', 45.68], ['Via Garibaldi 5, San Martino', 'Verona', undefined],
      ['Ospedale San Gerardo', 'Monza', 45.6], ['Via Orazio 10, Napoli, Campania', 'Napoli', 40.82], ['Via Roma 10, Lodi', 'Lodi', undefined],
      ['Via delle Baleniere 5, Ostia', 'Rho (MI)', 41.74], ['Piazza della Loggia 1', 'Brescia', 45.54], ['Via Marconi 12', 'Montecchio', undefined],
      ['Corso Vercelli 10 / Rho', 'Milano', undefined], ['20121 Milano, Piazza della Scala 5', 'Rho (MI)', 45.467],
      ['Corso Italia 100, piano 2, Sorrento', 'Sorrento', 40.626], ['Corso Italia 100 al 2° piano', 'Sorrento', 40.626],
      ['Corso Italia 100, scala B int. 4', 'Sorrento', 40.626], ['Corso Italia 100, Sorrento (piano terra)', 'Sorrento', 40.626],
      ['Corso Italia, 10 Piano di Sorrento', 'Sorrento', 40.631], ['Corso Italia 100, II° piano', 'Sorrento', 40.626],
      ['Via Roma, 12 piano primo, Viterbo', 'Viterbo', 42.42],
      ['Via Roma 5, Vittoria', 'Rho (MI)', 36.95], ['Piazza Dante 1, San Leo', 'Rho (MI)', 43.9], ['Piazza Dante 1, S. Leo', 'Rho (MI)', 43.9],
      ['Via Roma 5, Padova', 'Rho (MI)', 45.41], ['Via Roma 5', 'Borgo Vercelli', undefined],
      ['Via Garibaldi 5, San Martino', 'Rho (MI)', 45.68], ['Via San Giuliano 5', 'San Donato Milanese', 45.408],
      ['Via Garibaldi 5, Nocera', 'Nocera Superiore', 40.749], ['Via Roma 5, Treviso centro', 'Treviso', undefined],
      ['Via Roma 12/A1, Viterbo', 'Viterbo', 42.42], ['Via Roma 12/quater, Viterbo', 'Viterbo', 42.42],
    ] as const) assert.equal((await geocodeManual(address, { location }, p))?.lat, lat, `${address} · ${location}`);
  });
});

describe('the person\'s own calendar', () => {
  const m = () => {
    profile('pia');
    const job = posting('pia');
    saveNextInterview(job, 'pia', next({ where: 'Via Prova 1, scala B; citofono «Rossi»' }), WRITTEN);
    return db.getMatch(job, 'pia')!;
  };

  it('Google Calendar already filled in, an hour long', () => {
    const match = m();
    const url = new URL(googleCalendarUrl(match, match.application!.interview!));
    assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      action: 'TEMPLATE', text: 'Colloquio: Segretario/a <studio> · Studio & Prova', dates: '20261209T090000Z/20261209T100000Z',
      location: 'Via Prova 1, scala B; citofono «Rossi»', details: `Di persona.\nAnnuncio: ${match.url}`,
    });
    assert.ok(!url.search.includes('+'));
  });

  it('a file every calendar reads: one event, its lines short, nothing typed able to add one', async () => {
    const match = m();
    const res = await call('GET', `/api/interview.ics?profile=pia&job=${encodeURIComponent(match.jobId)}`);
    assert.equal(res.headers['content-type'], 'text/calendar; charset=utf-8');
    assert.equal(res.headers['content-disposition'], 'attachment; filename="colloquio.ics"');
    const lines = res.body.split('\r\n');
    assert.equal(lines.pop(), '');
    assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75 && !/[\r\n]/.test(l)));
    const whole = res.body.replaceAll('\r\n ', '').split('\r\n');
    assert.deepEqual([whole[0], whole.at(-2)], ['BEGIN:VCALENDAR', 'END:VCALENDAR']);
    assert.ok(whole.includes('DTSTART:20261209T090000Z') && whole.includes('DTEND:20261209T100000Z') && whole.includes('TRIGGER:-PT2H'));
    assert.ok(whole.includes('LOCATION:Via Prova 1\\, scala B\\; citofono «Rossi»'));
    assert.ok(whole.includes(`DESCRIPTION:Di persona.\\nAnnuncio: ${match.url}`));
    // A place longer than a line, folded and never in the middle of a letter
    const long = 'Via Prova 1, scala B; citofono «Rossi», al quarto piano perché lì c’è la selezione: più su, è già così';
    const file = (now: number) => interviewIcs(match, { ...match.application!.interview!, where: long }, now);
    const folded = file(WRITTEN).split('\r\n');
    assert.ok(folded.every((l) => Buffer.byteLength(l) <= 75) && folded.some((l) => l.startsWith(' ')));
    assert.ok(file(WRITTEN).replaceAll('\r\n ', '').includes(`LOCATION:${long.replace(/[\\,;]/g, '\\$&')}\r\n`));
    // Opened again later, it takes the place of the event already there
    const [uid, order] = [/^UID:.+$/m, /^SEQUENCE:(\d+)$/m];
    assert.equal(uid.exec(file(WRITTEN))![0], uid.exec(file(WRITTEN + 60_000))![0]);
    assert.ok(Number(order.exec(file(WRITTEN + 60_000))![1]) > Number(order.exec(file(WRITTEN))![1]));
    const nasty = interviewIcs({ ...match, title: 'A\r\nATTENDEE:x\\' }, match.application!.interview!, WRITTEN);
    assert.ok(!/^ATTENDEE/m.test(nasty));
    assert.match(nasty.replaceAll('\r\n ', ''), /SUMMARY:Colloquio: A\\nATTENDEE:x\\\\ · /);
  });

  it('the link of a call, however it was pasted', () => {
    assert.equal(callLink('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
    assert.equal(callLink('Partecipa qui: https://zoom.us/j/1?pwd=x. A presto'), 'https://zoom.us/j/1?pwd=x');
    assert.equal(callLink('meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
    for (const words of ['', 'Teams, mi mandano il link', 'javascript:alert(1)', 'https://']) assert.equal(callLink(words), null, words);
  });

  it('a whole invitation pasted: its call, not the help page before it, and its ID and code in sight', () => {
    const teams = 'Microsoft Teams Serve aiuto?<https://aka.ms/JoinTeamsMeeting?omkt=it-IT> Partecipa ora<https://teams.microsoft.com/l/meetup-join/19%3a1> ID riunione: 123 456 Passcode: aB1';
    assert.equal(callLink(teams), 'https://teams.microsoft.com/l/meetup-join/19%3a1');
    assert.equal(callWords(teams), 'Microsoft Teams Serve aiuto? Partecipa ora ID riunione: 123 456 Passcode: aB1');
    const outlook = 'https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2F';
    assert.equal(callLink(`Serve aiuto?<${outlook}aka.ms%2FJoinTeamsMeeting> <${outlook}teams.microsoft.com%2Fl%2F1>`), `${outlook}teams.microsoft.com%2Fl%2F1`);
    for (const link of ['https://zoom.us/j/1?pwd=x', 'meet.google.com/abc-defg-hij']) assert.equal(callWords(link), '');
    assert.equal(callWords('Teams, mi mandano il link.'), 'Teams, mi mandano il link');
    assert.equal(callWords('Su Zoom: https://zoom.us/j/1'), 'Su Zoom');
    assert.equal(callLink('https://aka.ms/colloquio'), 'https://aka.ms/colloquio');
  });
});
