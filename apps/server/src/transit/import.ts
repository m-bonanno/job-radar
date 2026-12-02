// Timetable import: `npm run transit:import` (from the repository root).
//
// Any city: `npm run transit:import -- --gtfs <feed.zip or folder>` reads a GTFS feed (the open format most
// transport companies publish) instead of the PDFs below; stops come with their positions.
//
// Reads the urban (01_Urbano_PG_Inv.pdf) and night (20261109-gimo-orari.pdf) timetables in
// data/transit/, writes data/transit/timetable.json (trips) and data/transit/stops.json (stop
// positions), and prints a summary to check against the PDFs. Options:
//   --no-stops      parse only, keep the stop positions as they are
//   --show <line>   print every trip of that line (e.g. --show G) with its source page
// The PDFs and everything derived from them stay in data/ (git-ignored).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bboxLines, fmt, parseTimetable, type Trip } from './parse.ts';
import { locateStops, TRANSIT_DIR } from './stops.ts';
import { gtfsNetwork, isFeed, readFeed } from './gtfs.ts';
import { localDay } from '../time.ts';

const SOURCES = [
  { pdf: '01_Urbano_PG_Inv.pdf', text: 'urbano.txt', label: 'Urbano Perugia, orario invernale 15/11/2026 - 8/6/2027' },
  { pdf: '20261109-gimo-orari.pdf', text: 'gimo.txt', label: 'Linee notturne NB1-NB4 (Gimo), fino al 31/12/2026' },
];
export const TIMETABLE_FILE = resolve(TRANSIT_DIR, 'timetable.json');
export const STOPS_FILE = resolve(TRANSIT_DIR, 'stops.json');

const args = process.argv.slice(2);
const show = args.includes('--show') ? args[args.indexOf('--show') + 1] : undefined;
const log = (...a: unknown[]) => console.log(...a);

const gtfs = args.includes('--gtfs') ? args[args.indexOf('--gtfs') + 1] : undefined;
if (gtfs) {
  const path = resolve(process.cwd(), gtfs);
  if (!isFeed(path)) {
    console.error(`${path}: serve un feed GTFS (uno zip, o una cartella con stop_times.txt)`);
    process.exit(1);
  }
  const net = gtfsNetwork(readFeed(path), localDay(new Date()));
  const lines = new Set(net.trips.map((t) => t.line));
  log(`${net.sources[0]}: ${lines.size} linee, ${net.trips.length} corse, ${Object.keys(net.stops).length} fermate`);
  const byDay = new Map<string, number>();
  for (const t of net.trips) for (const d of t.days) byDay.set(d, (byDay.get(d) ?? 0) + 1);
  log(`Corse per tipo di giorno: ${[...byDay].sort().map(([d, n]) => `${d} ${n}`).join(', ')}`);
  mkdirSync(TRANSIT_DIR, { recursive: true });
  writeFileSync(TIMETABLE_FILE, JSON.stringify({
    generatedAt: new Date().toISOString(), sources: net.sources, validFrom: net.validFrom, validTo: net.validTo, trips: net.trips,
  }));
  writeFileSync(STOPS_FILE, JSON.stringify({ generatedAt: new Date().toISOString(), stops: net.stops, unresolved: [] }, null, 1));
  log(`Scritti ${TIMETABLE_FILE} e ${STOPS_FILE}`);
  process.exit(0);
}

const trips: Trip[] = [];
let failed = false;
for (const src of SOURCES) {
  const pdf = resolve(TRANSIT_DIR, src.pdf);
  if (!existsSync(pdf)) {
    console.error(`Manca ${pdf}`);
    failed = true;
    continue;
  }
  // The layout text is for reading along; the parser uses the word positions
  writeFileSync(resolve(TRANSIT_DIR, src.text), execFileSync('pdftotext', ['-layout', pdf, '-'], { maxBuffer: 64 << 20 }));
  const html = execFileSync('pdftotext', ['-bbox', pdf, '-'], { maxBuffer: 256 << 20 }).toString();
  const result = parseTimetable(bboxLines(html), src.pdf);
  log(`${src.pdf}: ${result.tables} tabelle, ${result.trips.length} corse, ${result.issues.length} problemi`);
  for (const i of result.issues) log(`  ! p. ${i.page} ${i.table}: ${i.message}`);
  trips.push(...result.trips);
}
if (failed || !trips.length) process.exit(1);

// Summary
const lines = new Set(trips.map((t) => t.line));
const byDayType = new Map<string, number>();
for (const t of trips) byDayType.set(t.dayType + (t.note ? ` [${t.note}]` : ''), (byDayType.get(t.dayType + (t.note ? ` [${t.note}]` : '')) ?? 0) + 1);
const stopNames = new Set(trips.flatMap((t) => t.stops.map((s) => s.stop)));
log(`\n${lines.size} linee: ${[...lines].join(' ')}`);
log(`${trips.length} corse, ${stopNames.size} fermate`);
for (const [k, n] of [...byDayType].sort((a, b) => b[1] - a[1])) log(`  ${String(n).padStart(5)}  ${k}`);

writeFileSync(TIMETABLE_FILE, JSON.stringify({
  generatedAt: new Date().toISOString(),
  sources: SOURCES.map((s) => s.label),
  validFrom: '2026-11-15',
  validTo: '2027-06-08',
  trips,
}));
log(`\nScritto ${TIMETABLE_FILE}`);

if (show) {
  for (const t of trips.filter((t) => t.line === show)) {
    log(`\n${t.line} ${t.dayType}${t.note ? ` [${t.note}]` : ''} - ${t.route} (${t.source.file} p. ${t.source.page}, blocco ${t.source.block}, colonna ${t.source.column})`);
    log(`  ${t.stops.map((s) => `${s.stop} ${fmt(s.time)}`).join(' > ')}`);
  }
}

if (!args.includes('--no-stops')) {
  log('\nPosizione delle fermate…');
  const { file, report } = await locateStops(trips, log);
  writeFileSync(STOPS_FILE, JSON.stringify(file, null, 1));
  log(`${report.total} fermate: ${Object.entries(report.bySource).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const l of report.lines) log(l);
  if (report.suspect.length) log(`Sospette (posizione incompatibile con gli orari):\n  ${report.suspect.join('\n  ')}`);
  if (file.unresolved.length) log(`Senza posizione: ${file.unresolved.join(', ')}`);
  log(`Scritto ${STOPS_FILE}`);
}
process.exit(0);
