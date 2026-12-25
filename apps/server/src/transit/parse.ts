// Parser for the Perugia bus timetables, from the word positions `pdftotext -bbox` reads off the PDF.
//
// A table starts with a header ("Linea G scolastica da lunedì a sabato <route>" or
// "NB1 feriale da lunedì a sabato"), the route description may continue on the next lines,
// then come rows "<STOP NAME>   hh.mm hh.mm |  hh.mm". Every column is one trip; "|" means the
// trip passes the stop without stopping, a blank means the trip doesn't go there. Long tables
// continue in further blocks below (the same stops again, more trips), each block with its
// own column positions. "Note" rows put a code (SLV, SS, ...) on some columns: those trips only
// run on some of the days of the table.
//
// Columns are found by horizontal position (clustered per block); note codes go to the column
// they are printed over (the -layout text does not keep them aligned). Anything that doesn't line up
// cleanly is reported and skipped, never guessed.

/** Days a trip runs: "S1".."S6" school-period Monday..Saturday, "N1".."N6" outside the school
 *  period, "H" Sundays and holidays, "HX" the special holidays (Christmas, New Year, 1 May) */
import type { TransitMode } from '../../../../shared/types.ts';

export type ServiceDay = `S${1 | 2 | 3 | 4 | 5 | 6}` | `N${1 | 2 | 3 | 4 | 5 | 6}` | 'H' | 'HX';

export interface StopTime {
  stop: string;
  /** Minutes after midnight of the service day (can exceed 1440 after midnight) */
  time: number;
  /** Nobody gets on, or off, here (a GTFS feed says it: a suburban bus inside the town) */
  noOn?: boolean;
  noOff?: boolean;
}

export interface Trip {
  id: string;
  line: string;
  /** Route description from the header, e.g. "Girasole_(G5/S.Mariano)-P.Italia" */
  route: string;
  /** Day type as printed in the header */
  dayType: string;
  /** Note code on the column, when any (SLV, SS, ...) */
  note?: string;
  days: ServiceDay[];
  /** First day the trip runs (a GTFS feed), ISO date: an interview may come before it */
  validFrom?: string;
  /** Last day the trip runs (night lines), ISO date */
  validUntil?: string;
  stops: StopTime[];
  /** A bus when absent (the PDF timetables); a GTFS feed says it per line */
  mode?: TransitMode;
  /** The company that runs it, for a GTFS feed (the PDF timetables are one company's) */
  operator?: string;
  /** Where it was read from, for checks against the PDF */
  source: { file: string; page: number; block: number; column: number };
}

export interface ParseIssue {
  file: string;
  page: number;
  table: string;
  message: string;
}

export interface ParseResult {
  trips: Trip[];
  issues: ParseIssue[];
  tables: number;
}

const WEEK = [1, 2, 3, 4, 5] as const;
const school = (days: readonly number[]) => days.map((d) => `S${d}` as ServiceDay);
const nonSchool = (days: readonly number[]) => days.map((d) => `N${d}` as ServiceDay);
const MON_SAT = [1, 2, 3, 4, 5, 6] as const;

/** Day types in table headers (order matters: "non scolastica" before "scolastica") */
const DAY_TYPES: { re: RegExp; days: ServiceDay[] }[] = [
  { re: /^non scolastica da luned[iì] a sabato/i, days: nonSchool(MON_SAT) },
  { re: /^scolastica da luned[iì] a venerd[iì]/i, days: school(WEEK) },
  { re: /^scolastica da luned[iì] a sabato/i, days: school(MON_SAT) },
  { re: /^scolastica sabato/i, days: school([6]) },
  { re: /^feriale da luned[iì] a sabato/i, days: [...school(MON_SAT), ...nonSchool(MON_SAT)] },
  { re: /^festivo escluso Natale-Capodanno-(Pasqua-)?1°\s*Maggio/i, days: ['H'] },
  { re: /^festivo speciale Natale-Capodanno-1°\s*Maggio/i, days: ['HX'] },
];

/** Note codes on columns (from the legends printed under the tables) */
const NOTE_DAYS: Record<string, ServiceDay[]> = {
  SLV: school(WEEK), // scolastica da lunedì a venerdì
  SLS: school(MON_SAT), // scolastica da lunedì a sabato
  NSLS: nonSchool(MON_SAT), // non scolastica da lunedì a sabato
  SS: school([6]), // scolastica sabato
  SM: school([2]), // scolastica martedì
  SG: school([4]), // scolastica giovedì
  FLV: [...school(WEEK), ...nonSchool(WEEK)], // feriale da lunedì a venerdì
  FLR: [...school([1, 3]), ...nonSchool([1, 3])], // feriale lunedì e mercoledì
  FMGV: [...school([2, 4, 5]), ...nonSchool([2, 4, 5])], // feriale martedì, giovedì e venerdì
  F5NSS: [...school(WEEK), ...nonSchool(MON_SAT)], // feriale da lunedì a venerdì; non scolastica sabato
  F5SS: [...school(MON_SAT), ...nonSchool(WEEK)], // feriale da lunedì a venerdì; scolastica sabato
  FLSOD: [...school(MON_SAT), ...nonSchool(MON_SAT)], // feriale da lunedì a sabato fino al 31 dicembre 2026
};
const NOTE_VALID_UNTIL: Record<string, string> = { FLSOD: '2026-12-31' };

const TIME = /^(\d\d)\.(\d\d)$/;
const HEADER = /^(?:Linea\s+(\S+)|(NB\d))\s+(.*)$/;

/** One word of the PDF with its box, in points (from `pdftotext -bbox`) */
export interface Word {
  x0: number;
  x1: number;
  y0: number;
  text: string;
}

/** Words of one printed line, left to right */
export interface TextLine {
  page: number;
  y: number;
  words: Word[];
  text: string;
}

const decode = (s: string) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Lines of words from the HTML that `pdftotext -bbox` writes */
export function bboxLines(html: string): TextLine[] {
  const lines: TextLine[] = [];
  html.split(/<page\b/).slice(1).forEach((pageHtml, p) => {
    const words: Word[] = [];
    for (const m of pageHtml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)<\/word>/g)) {
      words.push({ x0: Number(m[1]), y0: Number(m[2]), x1: Number(m[3]), text: decode(m[4]!) });
    }
    words.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const pageLines: TextLine[] = [];
    for (const w of words) {
      // Same line: tops within 2.5 pt (note codes are printed a little lower than the word "Note")
      const line = pageLines.at(-1);
      if (line && w.y0 - line.y <= 2.5) line.words.push(w);
      else pageLines.push({ page: p + 1, y: w.y0, words: [w], text: '' });
    }
    for (const l of pageLines) {
      l.words.sort((a, b) => a.x0 - b.x0);
      l.text = l.words.map((w) => w.text).join(' ');
    }
    lines.push(...pageLines);
  });
  return lines;
}

interface Token {
  /** Horizontal center, points */
  center: number;
  value: string; // "hh.mm", "|" or a note code
}

interface Row {
  name: string;
  line: TextLine;
  tokens: Token[];
}

interface Block {
  rows: Row[];
  /** Note row of the block (codes with their centers) */
  notes: Token[];
}

const center = (w: Word) => (w.x0 + w.x1) / 2;
const isToken = (w: Word) => TIME.test(w.text) || w.text === '|';

/** Split a line into the stop name and its time/pipe tokens; undefined when it has none */
function splitRow(line: TextLine): { name: string; tokens: Token[] } | undefined {
  const first = line.words.findIndex(isToken);
  if (first < 0) return undefined;
  const rest = line.words.slice(first);
  // Anything else among the times would make the row ambiguous
  if (!rest.every(isToken)) return undefined;
  return {
    name: line.words.slice(0, first).map((w) => w.text).join(' ').trim(),
    tokens: rest.map((w) => ({ center: center(w), value: w.text })),
  };
}

/** Text lines that are neither stops nor route descriptions */
function isNoise(text: string): boolean {
  const t = text.trim();
  return /Ascensore|A_Chiamata/.test(t) // legend of the map icons
    || /^[A-Z0-9]{2,6}\)\s/.test(t) // note legend "SLV) scolastica ..."
    || /^Z FerEstivo$/.test(t);
}

/** Smallest period N such that the stop names repeat every N rows (blocks of the same stops) */
function blockSize(names: string[]): number {
  for (let n = 2; n <= names.length / 2; n++) {
    if (names.length % n !== 0) continue;
    if (names.every((name, i) => name === names[i % n])) return n;
  }
  return names.length;
}

/** Column pitch is ~23 pt: centers within 6 pt of a column's first one are that column */
const COLUMN_TOLERANCE = 6;
/** Note codes are centered on their column, give or take a couple of points */
const NOTE_TOLERANCE = 8;

function clusterColumns(centers: number[]): number[][] {
  const sorted = [...centers].sort((a, b) => a - b);
  const clusters: number[][] = [];
  for (const c of sorted) {
    const last = clusters.at(-1);
    if (last && c - last[0]! <= COLUMN_TOLERANCE) last.push(c);
    else clusters.push([c]);
  }
  return clusters;
}

const minutes = (hhmm: string): number => {
  const m = TIME.exec(hhmm)!;
  return Number(m[1]) * 60 + Number(m[2]);
};

const where = (l: TextLine) => `p. ${l.page}, "${l.text.slice(0, 40)}"`;

export function parseTimetable(lines: TextLine[], file: string): ParseResult {
  const trips: Trip[] = [];
  const issues: ParseIssue[] = [];
  let tables = 0;

  // Find the headers, then parse each table up to the next header
  const headers: number[] = [];
  lines.forEach((l, i) => {
    const m = HEADER.exec(l.text);
    if (m && DAY_TYPES.some((d) => d.re.test(m[3]!.trim()))) headers.push(i);
  });

  for (let h = 0; h < headers.length; h++) {
    const start = headers[h]!;
    const end = headers[h + 1] ?? lines.length;
    const head = lines[start]!;
    const m = HEADER.exec(head.text)!;
    const lineId = m[1] ?? m[2]!;
    const rest = m[3]!.trim();
    const dt = DAY_TYPES.find((d) => d.re.test(rest))!;
    const dayType = dt.re.exec(rest)![0];
    let route = rest.slice(dayType.length).trim();
    const issue = (l: TextLine, message: string) =>
      issues.push({ file, page: l.page, table: `${lineId} ${dayType} (${route})`, message: `${message} [${where(l)}]` });
    tables++;

    // Rows and notes; route continuation lines before the first row
    const rows: Row[] = [];
    const notesBefore = new Map<number, Token[]>(); // row index -> notes printed just before it
    for (let i = start + 1; i < end; i++) {
      const line = lines[i]!;
      if (isNoise(line.text)) continue;
      if (line.words[0]!.text === 'Note') {
        notesBefore.set(rows.length, line.words.slice(1).map((w) => ({ center: center(w), value: w.text })));
        continue;
      }
      const row = splitRow(line);
      if (row) {
        if (!row.name) {
          issue(line, 'riga senza nome di fermata');
          continue;
        }
        rows.push({ ...row, line });
      } else if (line.words.some(isToken)) {
        issue(line, 'riga con orari e altro testo mescolati: ignorata');
      } else if (rows.length === 0 && notesBefore.size === 0) {
        const t = line.text.trim();
        route = `${route}${route && !route.endsWith('-') && !t.startsWith('-') ? ' ' : ''}${t}`;
      } else if (!/[a-z]/.test(line.text)) {
        // A stop no trip of this block serves (printed with no times)
        rows.push({ name: line.text.trim(), line, tokens: [] });
      } else {
        issue(line, 'riga non riconosciuta: ignorata');
      }
    }
    if (!rows.length) {
      issue(head, 'tabella senza fermate');
      continue;
    }

    // Blocks: the same stop list repeated
    const size = blockSize(rows.map((r) => r.name));
    const blocks: Block[] = [];
    for (let b = 0; b * size < rows.length; b++) {
      blocks.push({ rows: rows.slice(b * size, (b + 1) * size), notes: notesBefore.get(b * size) ?? [] });
    }
    for (const idx of notesBefore.keys()) {
      if (idx % size !== 0) issue(rows[Math.min(idx, rows.length - 1)]!.line, 'riga "Note" in mezzo a un blocco: ignorata');
    }
    if (size === rows.length && new Set(rows.map((r) => r.name)).size < rows.length / 2) {
      issue(head, 'blocchi non riconosciuti (la lista delle fermate non si ripete uguale)');
    }

    const tripsBefore = trips.length;
    blocks.forEach((block, b) => {
      const top = block.rows[0]!.line;
      if (block.rows.some((r) => r.line.page !== top.page)) issue(top, `blocco ${b + 1} diviso su due pagine`);
      const columns = clusterColumns(block.rows.flatMap((r) => r.tokens.map((t) => t.center)));
      const mids = columns.map((col) => (col[0]! + col.at(-1)!) / 2);

      // Notes: each code goes to the nearest column, which must be close and not taken
      const noteOf = new Map<number, string>();
      for (const n of block.notes) {
        let best = -1;
        mids.forEach((mid, c) => {
          if (Math.abs(mid - n.center) <= NOTE_TOLERANCE && (best < 0 || Math.abs(mid - n.center) < Math.abs(mids[best]! - n.center))) best = c;
        });
        if (best < 0) issue(top, `blocco ${b + 1}: nota "${n.value}" senza colonna`);
        else if (noteOf.has(best)) issue(top, `blocco ${b + 1}: due note sulla colonna ${best + 1}`);
        else noteOf.set(best, n.value);
      }

      columns.forEach((col, c) => {
        const lo = col[0]!;
        const hi = col.at(-1)!;
        const at = (t: Token) => t.center >= lo && t.center <= hi;
        const label = `blocco ${b + 1}, colonna ${c + 1}`;
        const stops: StopTime[] = [];
        let broken: string | undefined;
        for (const row of block.rows) {
          const hits = row.tokens.filter(at);
          if (hits.length > 1) broken = `due orari nella stessa colonna alla fermata ${row.name}`;
          const tok = hits[0];
          if (tok && tok.value !== '|') stops.push({ stop: row.name, time: minutes(tok.value) });
        }
        if (broken) {
          issue(top, `${label}: ${broken}; corsa scartata`);
          return;
        }
        if (stops.length < 2) {
          issue(top, `${label}: corsa con ${stops.length} fermata; scartata`);
          return;
        }
        // Times after midnight: a trip starting before 04:00 belongs to the evening before,
        // and a trip crossing midnight goes on counting from 24:00
        if (stops[0]!.time < 4 * 60) for (const s of stops) s.time += 1440;
        for (let k = 1; k < stops.length; k++) {
          const prev = stops[k - 1]!.time;
          if (stops[k]!.time < prev && prev - stops[k]!.time > 12 * 60) {
            for (let j = k; j < stops.length; j++) stops[j]!.time += 1440;
          }
        }
        const back = stops.findIndex((s, k) => k > 0 && s.time < stops[k - 1]!.time);
        if (back > 0) {
          issue(top, `${label}: orari non crescenti a ${stops[back]!.stop} `
            + `(${fmt(stops[back - 1]!.time)} → ${fmt(stops[back]!.time)}); corsa scartata`);
          return;
        }
        const gap = stops.findIndex((s, k) => k > 0 && s.time - stops[k - 1]!.time > 40);
        if (gap > 0) {
          issue(top, `${label}: ${stops[gap]!.time - stops[gap - 1]!.time} min tra ${stops[gap - 1]!.stop} `
            + `e ${stops[gap]!.stop}; corsa scartata (da verificare a mano)`);
          return;
        }

        const note = noteOf.get(c);
        let days = dt.days;
        if (note) {
          if (!(note in NOTE_DAYS)) {
            issue(top, `${label}: nota sconosciuta "${note}"; corsa scartata`);
            return;
          }
          const allowed = new Set(dt.days);
          days = NOTE_DAYS[note]!.filter((d) => allowed.has(d));
          if (!days.length) {
            issue(top, `${label}: la nota ${note} non è compatibile con "${dayType}"; corsa scartata`);
            return;
          }
        }
        trips.push({
          id: `${file.replace(/\W.*/, '')}:${top.page}:${start}:${b + 1}:${c + 1}`,
          line: lineId,
          route,
          dayType,
          ...(note && { note }),
          days,
          ...(note && NOTE_VALID_UNTIL[note] && { validUntil: NOTE_VALID_UNTIL[note] }),
          stops,
          source: { file, page: top.page, block: b + 1, column: c + 1 },
        });
      });
    });
    if (trips.length === tripsBefore) issue(head, 'nessuna corsa letta');
  }
  return { trips, issues, tables };
}

export function fmt(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
