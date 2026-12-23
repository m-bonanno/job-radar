// «La mia carriera» (#338), apart from its components (no DOM here: tested in Node): what each figure reads like, what the
// form takes, and where things are on the charts. The figures themselves are worked out in shared/career.ts.

import {
  atTodaysPrices, FULL_TIME, LAST_PRICES, monthName, monthOf, monthsText, PAY_LIMITS, pricesAt, readMonth, until, writeMonth, yearlyGross,
  type CareerJob, type Growth, type Month, type PayLine, type Rise,
} from '../../../../shared/career.ts';
import { euro } from '../../../../shared/pay.ts';
import type { PayRow } from '../../../../shared/types.ts';

// ---- Words ----------------------------------------------------------------------------------------

/** «22.000 €» */
export const money = (n: number) => `${euro(n)} €`;
/** An amount as it was written, its cents too: read again by the form, it is still the same */
const written = (n: number) => n.toLocaleString('it-IT', { useGrouping: 'always', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
/** What comes out of a calculation: to the nearest ten */
export const round = (n: number) => Math.round(n / 10) * 10;
const signs = { signDisplay: 'exceptZero' } as const;
/** «+7,3%» */
export const percent = (r: number) => `${(r * 100).toLocaleString('it-IT', { ...signs, maximumFractionDigits: 1 })}%`;

/** «22.000 € lordi l'anno» and «40 ore»; «1.450 € netti al mese per 13 mensilità, circa 22.370 € lordi l'anno (stima)» */
export function payParts(row: Pick<PayRow, 'gross' | 'net' | 'hours'>): string[] {
  const pay = row.net
    ? `${written(row.net.monthly)} € netti al mese per ${row.net.payments} mensilità, circa ${money(yearlyGross(row))} lordi l'anno (stima)`
    : `${written(row.gross!)} € lordi l'anno`;
  return [pay, `${row.hours.toLocaleString('it-IT')} ${row.hours === 1 ? 'ora' : 'ore'}`];
}
export const payText = (row: Parameters<typeof payParts>[0]) => payParts(row).join(' · ');

/** Against the pay before it: «Rispetto a prima +1.500 € (+7,3%), prezzi nello stesso periodo +0,7%.» */
export function riseText(rise: Rise): string {
  const euros = round(rise.euros);
  const change = euros === 0 ? 'Come prima' : `Rispetto a prima ${euros.toLocaleString('it-IT', { ...signs, useGrouping: 'always' })} € (${percent(rise.percent)})`;
  return `${change}${rise.scaled ? `, riportato a ${FULL_TIME} ore` : ''}, ${
    rise.prices === null ? 'e prima del 1996 non ci sono dati sui prezzi' : `prezzi nello stesso periodo ${percent(rise.prices)}`}.`;
}

/** «Oggi varrebbero 27.800 €.»; null for a pay of these months, or with no prices for its month */
export function todayText(line: Pick<PayLine, 'gross' | 'start'>): string | null {
  const today = line.start < LAST_PRICES ? atTodaysPrices(line.gross, line.start) : null;
  return today === null ? null : `Oggi varrebbero ${money(round(today))}.`;
}

export const outsideText = (line: Pick<PayLine, 'outside'>): string | null =>
  (line.outside ? `Comincia ${line.outside === 'before' ? 'prima dell\'inizio' : 'dopo la fine'} di questo lavoro: controlla le date.` : null);

/** «da marzo 2015 a oggi», «da marzo 2015 a giugno 2024, fine dell'ultimo lavoro» */
export const growthWhen = ({ first, now }: Pick<Growth, 'first' | 'now'>): string =>
  `da ${monthName(first.start)} ${now.last ? `${until(now.line.job.to)}, fine dell'ultimo lavoro` : 'a oggi'}`;

// ---- The form of a pay ----------------------------------------------------------------------------

export interface PayDraft {
  month: number;
  year: string;
  kind: 'gross' | 'net';
  amount: string;
  payments: number;
  hours: string;
}

/** A new pay of a job: from its first month when it has none yet, else from this one (its last, once it is over) */
export function newPay(job: CareerJob, rows: number, now: Month): PayDraft {
  const from = rows ? Math.min(now, job.end - 1) : job.start;
  return { month: (from % 12) + 1, year: String(Math.floor(from / 12)), kind: 'gross', amount: '', payments: 13, hours: String(FULL_TIME) };
}

export function draftOf(row: PayRow): PayDraft {
  const from = readMonth(row.from);
  return {
    month: (from % 12) + 1, year: String(Math.floor(from / 12)), kind: row.net ? 'net' : 'gross', amount: written(row.net?.monthly ?? row.gross!),
    payments: row.net?.payments ?? 13, hours: row.hours.toLocaleString('it-IT'),
  };
}

/** An amount as people write it: «22.000», «22000», «1.450,50», «1450.50 €»; null when it isn't one */
export function readAmount(text: string): number | null {
  const t = text.replace(/[\s€]/g, '');
  const plain = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(t) ? t.replaceAll('.', '') : t;
  return /^\d+(?:[.,]\d+)?$/.test(plain) ? Number(plain.replace(',', '.')) : null;
}

export type PayProblems = Partial<Record<'year' | 'amount' | 'hours', string>>;

const inside = (n: number | null, [min, max]: readonly [number, number]): n is number => n !== null && n >= min && n <= max;
const EXAMPLE = { gross: '22.000', net: '1.450' } as const;
const WHAT = { gross: 'il lordo di un anno', net: 'il netto di un mese' } as const;

/** What the form says as a pay, or what to correct: never one that cleanCareer (shared/career.ts) would leave out */
export function readPay(draft: PayDraft, others: readonly PayRow[], now: Month): Pick<PayRow, 'from' | 'gross' | 'net' | 'hours'> | { problems: PayProblems } {
  const problems: PayProblems = {};
  const year = /^\s*\d{4}\s*$/.test(draft.year) ? Number(draft.year) : 0;
  const from = monthOf(year, draft.month);
  if (year < 1950) problems.year = 'Scrivi l\'anno con quattro cifre.';
  else if (from > now) problems.year = 'Questo mese deve ancora arrivare.';
  else if (others.some((r) => r.from === writeMonth(from))) problems.year = `C'è già uno stipendio da ${monthName(from)}: correggi quello.`;
  const { kind } = draft;
  const amount = readAmount(draft.amount);
  const [min, max] = PAY_LIMITS[kind];
  if (!inside(amount, PAY_LIMITS[kind])) problems.amount = `Scrivi ${WHAT[kind]}, tra ${euro(min)} e ${euro(max)} €, per esempio ${EXAMPLE[kind]}.`;
  const hours = readAmount(draft.hours);
  if (!inside(hours, PAY_LIMITS.hours)) problems.hours = `Da ${PAY_LIMITS.hours[0]} a ${PAY_LIMITS.hours[1]} ore.`;
  if (Object.keys(problems).length || amount === null || hours === null) return { problems };
  return { from: writeMonth(from), gross: kind === 'gross' ? amount : null, net: kind === 'net' ? { monthly: amount, payments: draft.payments } : null, hours };
}

// ---- Positions ------------------------------------------------------------------------------------

export interface PlotPoint {
  at: Month;
  gross: number;
}

/**
 * The line of the pay as it was paid, a step at each change: one piece for each stretch of months with nothing in between. A
 * raise goes on from its own job's, when another job ended that month too
 */
export function payRuns(lines: readonly PayLine[]): PlotPoint[][] {
  const runs: { points: PlotPoint[]; job: CareerJob }[] = [];
  for (const { start, end, gross, job } of lines) {
    const step = [{ at: start, gross }, { at: end, gross }];
    const over = runs.filter((r) => r.points.at(-1)!.at === start);
    const before = over.find((r) => r.job === job) ?? over[0];
    if (before) {
      before.points.push(...step);
      before.job = job;
    } else runs.push({ points: step, job });
  }
  return runs.map((r) => r.points);
}

/**
 * What the first pay would need to be, month by month, to keep up with prices, up to where the growth is measured: with the
 * hours of the pay of that month (the last one's, between two jobs), so that the two lines can be compared all along
 */
export function keepingUp(lines: readonly PayLine[], growth: Growth | null): PlotPoint[] {
  const old = growth && pricesAt(growth.first.start);
  if (!growth || !old) return [];
  const { first, to } = growth;
  let { hours } = first.row;
  return Array.from({ length: to - first.start + 1 }, (_, i) => {
    const at = first.start + i;
    const there = lines.filter((l) => l.start <= at && at < l.end).map((l) => l.row.hours);
    if (there.length) hours = Math.max(...there);
    return { at, gross: first.full * (hours / FULL_TIME) * pricesAt(at)! / old };
  });
}

/** The Januaries to write under a line of years `width` wide: with room between them, and none cut by an edge */
export function yearTicks(x: (at: Month) => number, start: Month, end: Month, width: number): Month[] {
  const room = Math.floor(width / 48);
  const [first, last] = [Math.ceil(start / 12), Math.floor(end / 12)];
  const step = [1, 2, 5, 10, 20, 50].find((s) => Math.floor(last / s) - Math.ceil(first / s) < room) ?? 100;
  const years: Month[] = [];
  for (let y = Math.ceil(first / step) * step; y <= last; y += step) years.push(y * 12);
  return years.filter((at) => x(at) >= 16 && x(at) <= width - 16);
}

/** The time with no job written before each job (by its id), once every one before it was over */
export function gapsBefore(jobs: readonly CareerJob[]): Map<string, string> {
  const gaps = new Map<string, string>();
  let before: CareerJob | undefined;
  for (const job of jobs) {
    if (before && job.start > before.end && before.to !== 'now') {
      const about = before.to.month === null || job.from.month === null;
      // Two years in a row without the months («2018», then «2019»): nothing says there was a gap
      if (!about || job.from.year - before.to.year > 1) gaps.set(job.id, `${about ? 'Circa ' : ''}${monthsText(job.start - before.end)} senza lavoro registrato`);
    }
    if (!before || job.end > before.end) before = job;
  }
  return gaps;
}
