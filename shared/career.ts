// «La mia carriera» (#338): the dates of «Il tuo CV» read as months, and every figure of the page, for the browser and the
// server. The pay is brought to 40 hours a week before it is compared, as the averages of Eurostat are.

import { AVERAGES, PRICES } from './averages.ts';
import { MONTHS } from './cloudAi.ts';
import { idOf, newId } from './cv.ts';
import { euro, grossFromNet, netYearly, yearlyOffer, type PayInput } from './pay.ts';
import { agencyKey } from './rules.ts';
import type { AgeBand, Career, CvExperience, OccupationGroup, PayRow, PayView } from './types.ts';

// ---- Dates ----------------------------------------------------------------------------------------

/** A month as a number, so that months can be counted: 12 a year */
export type Month = number;
export const monthOf = (year: number, month: number): Month => year * 12 + month - 1;
export const thisMonth = (d = new Date()): Month => monthOf(d.getFullYear(), d.getMonth() + 1);
/** "2021-03" */
export const readMonth = (text: string): Month => monthOf(Number(text.slice(0, 4)), Number(text.slice(5, 7)));
export const writeMonth = (m: Month) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
/** «marzo 2021» */
export const monthName = (m: Month) => `${MONTHS[m % 12]} ${Math.floor(m / 12)}`;

export interface WrittenDate {
  year: number;
  /** null: only the year was written */
  month: number | null;
}

const FIRST_YEAR = 1950;
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NOW = new Set(['oggi', 'in corso', 'attuale', 'attualmente', 'presente', 'tuttora', 'present', 'current', 'today']);

/** A date as people write it in a CV: «2021», «marzo 2021», «mar. 2021», «03/2021», «1/3/2021», «oggi»; null when it isn't one */
export function readDate(text: string, now = thisMonth()): WrittenDate | 'now' | null {
  const t = text.toLowerCase().replace(/(?<=\d)\.(?=\d)/g, '/').replace(/[.,]/g, ' ').replace(/\s*([/-])\s*/g, '$1').replace(/\s+/g, ' ').trim()
    .replace(/^(?:fino )?(?:dal?|al?|ad|from|to) /, '');
  if (NOW.has(t)) return 'now';
  const date = (year: string, month: number | null, day = '1'): WrittenDate | null => {
    const y = Number(year);
    const ok = y >= FIRST_YEAR && y <= Math.floor(now / 12) + 1 && (month === null || (month >= 1 && month <= 12)) && Number(day) >= 1 && Number(day) <= 31;
    return ok ? { year: y, month } : null;
  };
  let m = /^(\d{4})$/.exec(t);
  if (m) return date(m[1]!, null);
  m = /^(?:(\d{1,2})[/-])?(\d{1,2})[/-](\d{4})$/.exec(t);
  if (m) return date(m[3]!, Number(m[2]), m[1]);
  m = /^(\d{4})[/-](\d{1,2})$/.exec(t);
  if (m) return date(m[1]!, Number(m[2]));
  m = /^(?:(\d{1,2})[°º]? ?)?([a-z]{3,})[ /-](\d{4})$/.exec(t);
  if (!m) return null;
  const month = [MONTHS, MONTHS_EN].map((names) => names.findIndex((name) => name.startsWith(m[2]!))).find((i) => i >= 0);
  return month === undefined ? null : date(m[3]!, month + 1, m[1]);
}

export interface CareerJob {
  id: string;
  role: string;
  employer: string;
  place: string;
  from: WrittenDate;
  to: WrittenDate | 'now';
  /** Its months, the last one left out: a year alone counts from its middle, so 2019-2021 and 2021-2023 touch */
  start: Month;
  end: Month;
  /** One of its dates is a year alone: its length is «circa» */
  about: boolean;
}

export interface UnreadJob {
  id: string;
  role: string;
  employer: string;
  place: string;
  /** What to correct in «Il tuo CV» */
  why: string;
  /** Its end is missing, unreadable or «oggi»: it may be the job of today */
  maybeNow: boolean;
}

/** The jobs of the CV whose dates can be read, the first one first, and the others with what to correct */
export function readJobs(experiences: readonly CvExperience[], now = thisMonth()): { jobs: CareerJob[]; unread: UnreadJob[] } {
  const jobs: CareerJob[] = [];
  const unread: UnreadJob[] = [];
  const middle = (year: number) => monthOf(year, 7);
  for (const { id, role, employer, place, from: wroteFrom, to: wroteTo } of experiences) {
    const job = { id, role, employer, place };
    const from = readDate(wroteFrom, now);
    const to = readDate(wroteTo, now);
    const ahead = (d: WrittenDate) => (d.month === null ? d.year > Math.floor(now / 12) : monthOf(d.year, d.month) > now);
    const wrong = (why: string) => unread.push({ ...job, why, maybeNow: to === null || to === 'now' || ahead(to) });
    if (!wroteFrom.trim()) wrong('Manca quando è iniziato.');
    else if (from === null || from === 'now') wrong(`Non si capisce quando è iniziato: «${wroteFrom}». Scrivi, per esempio, «marzo 2021».`);
    else if (ahead(from)) wrong('L\'inizio è nel futuro.');
    else if (!wroteTo.trim()) wrong('Manca quando è finito: scrivi «oggi» se è il lavoro di adesso.');
    else if (to === null) wrong(`Non si capisce quando è finito: «${wroteTo}». Scrivi, per esempio, «giugno 2023», o «oggi» se è il lavoro di adesso.`);
    else if (to !== 'now' && ahead(to)) wrong('La fine è nel futuro: scrivi «oggi» se è il lavoro di adesso.');
    // Which comes first is asked of the years alone when one of the two has no month
    else if (to !== 'now' && (to.year < from.year || (to.year === from.year && to.month !== null && from.month !== null && to.month < from.month))) {
      wrong('La fine viene prima dell\'inizio.');
    } else {
      let start = from.month === null ? Math.min(middle(from.year), now) : monthOf(from.year, from.month);
      let end = to === 'now' ? now + 1 : to.month === null ? Math.min(middle(to.year), now + 1) : monthOf(to.year, to.month) + 1;
      // At least a month, beside the date that says it
      if (end <= start) {
        if (from.month === null && to !== 'now' && to.month !== null) start = end - 1;
        else end = start + 1;
      }
      jobs.push({ ...job, from, to, start, end, about: from.month === null || (to !== 'now' && to.month === null) });
    }
  }
  return { jobs: jobs.sort((a, b) => a.start - b.start || a.end - b.end), unread };
}

const dateName = (d: WrittenDate) => (d.month === null ? String(d.year) : monthName(monthOf(d.year, d.month)));
/** «al 2023», «a giugno 2023», «a oggi» */
export const until = (d: WrittenDate | 'now') => (d === 'now' ? 'a oggi' : `${d.month === null ? 'al' : 'a'} ${dateName(d)}`);

/** «da marzo 2021 a oggi», «dal 2019 al 2021», «nel 2021» */
export function jobWhen({ from, to }: Pick<CareerJob, 'from' | 'to'>): string {
  if (to !== 'now' && from.year === to.year && from.month === to.month) return `${from.month === null ? 'nel' : 'a'} ${dateName(from)}`;
  return `${from.month === null ? 'dal' : 'da'} ${dateName(from)} ${until(to)}`;
}

/** «2 anni e 3 mesi» */
export function monthsText(months: number): string {
  const [years, rest] = [Math.floor(months / 12), months % 12];
  return [years && `${years} ${years === 1 ? 'anno' : 'anni'}`, rest && `${rest} ${rest === 1 ? 'mese' : 'mesi'}`].filter(Boolean).join(' e ');
}

/** «circa 2 anni»; null for a job of one year alone, which says nothing on how long it was */
export function jobLength(job: CareerJob): string | null {
  if (job.to !== 'now' && job.to.year === job.from.year && job.about) return null;
  return `${job.about ? 'circa ' : ''}${monthsText(job.end - job.start)}`;
}

// ---- What is saved --------------------------------------------------------------------------------

export const PAY_LIMITS = { rows: 100, gross: [1000, 1_000_000], net: [100, 50_000], payments: [12, 16], hours: [1, 48] } as const;
export const FULL_TIME = 40;

export const OCCUPATION_GROUPS: Record<OccupationGroup, string> = {
  OC1: 'Dirigenti', OC2: 'Professioni con laurea', OC3: 'Professioni tecniche', OC4: 'Lavoro d\'ufficio', OC5: 'Negozi, ristorazione e servizi',
  OC6: 'Agricoltura e giardinaggio', OC7: 'Operai specializzati e artigiani', OC8: 'Conduzione di impianti e veicoli', OC9: 'Lavoro non qualificato',
};
export const AGE_BANDS: Record<AgeBand, string> = { Y_LT30: 'Meno di 30 anni', 'Y30-49': 'Da 30 a 49 anni', Y_GE50: '50 anni e oltre' };

export const emptyCareer = (): Career => ({ pay: [], group: null, age: null, updatedAt: '' });

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
const within = (v: unknown, [min, max]: readonly [number, number]): v is number => typeof v === 'number' && v >= min && v <= max;

/** What the page sent, made safe to keep: a pay that doesn't fit is left out (the page's form says so before) */
export function cleanCareer(body: unknown): Career {
  const b = isObj(body) ? body : {};
  const ids = new Set<string>();
  const pay = (Array.isArray(b.pay) ? b.pay.slice(0, PAY_LIMITS.rows) : []).filter(isObj).flatMap((r, i): PayRow[] => {
    const net = isObj(r.net) ? r.net : {};
    const gross = within(r.gross, PAY_LIMITS.gross) ? r.gross : null;
    const monthly = within(net.monthly, PAY_LIMITS.net) && within(net.payments, PAY_LIMITS.payments) && Number.isInteger(net.payments)
      ? { monthly: net.monthly, payments: net.payments } : null;
    const from = typeof r.from === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(r.from) && readDate(r.from) !== null ? r.from : null;
    if (typeof r.jobId !== 'string' || !r.jobId || !from || !within(r.hours, PAY_LIMITS.hours) || (gross === null) === (monthly === null)) return [];
    const jobName = typeof r.jobName === 'string' ? r.jobName.trim().slice(0, 330) : '';
    return [{ id: idOf(r, 'pay', i, ids), jobId: r.jobId.slice(0, 40), jobName, from, gross, net: monthly, hours: r.hours }];
  });
  return {
    pay,
    group: Object.hasOwn(OCCUPATION_GROUPS, b.group as string) ? (b.group as OccupationGroup) : null,
    age: Object.hasOwn(AGE_BANDS, b.age as string) ? (b.age as AgeBand) : null,
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt.slice(0, 40) : '',
  };
}

export const jobName = (e: Pick<CvExperience, 'role' | 'employer'>) => [e.role, e.employer].filter(Boolean).join(' · ');

/**
 * The jobs read again from the CV with the ids their pay is kept by. First the saved job's with the same employer, role and
 * month; then, of those left, the one of the same employer begun in the same year (by the role, when a year can't be
 * read), unless both the role and the month are others; without an employer, by year and role. Only when no other job
 * fits; a new id for the rest
 */
export function keepIds(filled: readonly CvExperience[], saved: readonly CvExperience[]): CvExperience[] {
  const plain = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const began = (e: CvExperience) => {
    const d = readDate(e.from);
    return d && d !== 'now' ? d : null;
  };
  const sameRole = (a: CvExperience, b: CvExperience) => plain(a.role) !== '' && plain(a.role) === plain(b.role);
  const like = (a: CvExperience, b: CvExperience) => {
    const [ka, da, db] = [agencyKey(a.employer), began(a), began(b)];
    if (ka !== agencyKey(b.employer)) return false;
    if (!da || !db) return ka !== '' && sameRole(a, b);
    return da.year === db.year && (sameRole(a, b) || (ka !== '' && (da.month === null || db.month === null || da.month === db.month)));
  };
  const same = (a: CvExperience, b: CvExperience) => like(a, b) && sameRole(a, b) && began(a)?.month === began(b)?.month;
  const own = new Map<CvExperience, string>();
  for (const fits of [same, like]) {
    const taken = new Set(own.values());
    const left = filled.filter((e) => !own.has(e));
    for (const e of left) {
      const mine = saved.filter((s) => !taken.has(s.id) && fits(e, s));
      if (mine.length === 1 && left.filter((f) => fits(f, mine[0]!)).length === 1) own.set(e, mine[0]!.id);
    }
  }
  const used = new Set(saved.map((e) => e.id));
  return filled.map((e) => {
    const id = own.get(e) ?? newId('exp', used);
    used.add(id);
    return { ...e, id };
  });
}

// ---- Pay and prices -------------------------------------------------------------------------------

/** The last month there are prices for */
export const LAST_PRICES: Month = monthOf(1996, 1) + PRICES.length - 1;

/** The price index of a month: the last one after the figures end, null before 1996 */
export function pricesAt(m: Month): number | null {
  return PRICES[Math.min(m, LAST_PRICES) - monthOf(1996, 1)] ?? null;
}

/** What a pay of that month would need to be with today's prices */
export function atTodaysPrices(gross: number, m: Month): number | null {
  const then = pricesAt(m);
  return then === null ? null : gross * PRICES.at(-1)! / then;
}

export const fullTime = (gross: number, hours: number) => gross * FULL_TIME / hours;
/** The yearly gross: as written, or worked out from the net (an estimate) */
export const yearlyGross = (r: Pick<PayRow, 'gross' | 'net'>) => r.gross ?? (r.net ? grossFromNet(r.net.monthly * r.net.payments) : 0);

export interface PayLine {
  row: PayRow;
  job: CareerJob;
  /** Yearly gross, on the hours of its week, and brought to 40 */
  gross: number;
  full: number;
  /** Worked out from a net */
  estimated: boolean;
  start: Month;
  end: Month;
  /** It begins out of its job's dates */
  outside: 'before' | 'after' | null;
}

/** Each pay for the months it lasted, job by job in time: until the next one of its job, or the job's end */
export function payLines(jobs: readonly CareerJob[], pay: readonly PayRow[]): PayLine[] {
  return jobs.flatMap((job) => {
    const rows = pay.filter((r) => r.jobId === job.id).sort((a, b) => a.from.localeCompare(b.from));
    return rows.map((row, i): PayLine => {
      const start = readMonth(row.from);
      const next = rows[i + 1];
      const year = Math.floor(start / 12);
      const { from, to } = job;
      const before = from.month === null ? year < from.year : start < monthOf(from.year, from.month);
      const after = to !== 'now' && (to.month === null ? year > to.year : start > monthOf(to.year, to.month));
      const gross = yearlyGross(row);
      return {
        row, job, gross, full: fullTime(gross, row.hours), estimated: row.net !== null, start,
        end: Math.min(next ? readMonth(next.from) : Infinity, Math.max(job.end, start + 1)), outside: before ? 'before' : after ? 'after' : null,
      };
    });
  });
}

export interface Rise {
  /** On 40 hours a week */
  euros: number;
  percent: number;
  /** How much prices moved in the same time, and the rise beyond them; null without prices for one of the two */
  prices: number | null;
  real: number | null;
  /** One of the two pays isn't of 40 hours */
  scaled: boolean;
}

/**
 * How each pay (by its id) moved from the one before it in its job; a job's first pay, from the last one of the job before.
 * Nothing when another job went on beyond the month this one began: a second job is neither a rise nor a cut
 */
export function rises(jobs: readonly CareerJob[], lines: readonly PayLine[]): Map<string, Rise> {
  const found = new Map<string, Rise>();
  for (const line of lines) {
    const before = lines.filter((l) => l.job === line.job && l.start <= line.start && lines.indexOf(l) < lines.indexOf(line)).at(-1)
      ?? lastBefore(line.job, jobs, lines, line.start);
    if (!before) continue;
    const [old, now] = [pricesAt(before.start), pricesAt(line.start)];
    const ratio = line.full / before.full;
    const prices = old && now ? now / old : null;
    found.set(line.row.id, {
      euros: line.full - before.full, percent: ratio - 1, prices: prices === null ? null : prices - 1, real: prices === null ? null : ratio / prices - 1,
      scaled: line.row.hours !== FULL_TIME || before.row.hours !== FULL_TIME,
    });
  }
  return found;
}

/** The last pay of the job left to begin `job`, of those begun `by` its own */
function lastBefore(job: CareerJob, jobs: readonly CareerJob[], lines: readonly PayLine[], by: Month): PayLine | undefined {
  const earlier = jobs.filter((j) => j !== job && j.start <= job.start);
  const goesOn = ({ to }: CareerJob) => {
    // By the year when one of the two dates has no month
    if (to === 'now') return true;
    return to.month === null || job.from.month === null ? to.year > job.from.year : monthOf(to.year, to.month) > monthOf(job.from.year, job.from.month);
  };
  if (earlier.some(goesOn)) return undefined;
  return mainPay(lastJobs(earlier), lines, by);
}

/** The jobs that ended last: more than one when two ended in the same month */
const lastJobs = (jobs: readonly CareerJob[]) => jobs.filter((j) => j.end === Math.max(...jobs.map((k) => k.end)));

/** What these jobs paid in a month, the last pay begun by then: of the job with most hours */
const mainPay = (jobs: readonly CareerJob[], lines: readonly PayLine[], at: Month): PayLine | undefined =>
  jobs.flatMap((job) => lines.filter((l) => l.job === job && l.start <= at).at(-1) ?? []).sort((a, b) => b.row.hours - a.row.hours)[0];

export interface PayNow {
  line: PayLine;
  /** Not working now: the last pay, and when its job ended */
  last: boolean;
}

/**
 * The pay of today: of the job with most hours when there are several; the last one of the last job for who isn't working
 * now. null without it, and when a job whose dates can't be read may be today's: an older pay would pass for the last one
 */
export function payNow(jobs: readonly CareerJob[], unread: readonly UnreadJob[], lines: readonly PayLine[], now = thisMonth()): PayNow | null {
  const today = jobs.filter((j) => j.to === 'now');
  const last = today.length === 0;
  if (last && unread.some((j) => j.maybeNow)) return null;
  const line = mainPay(last ? lastJobs(jobs) : today, lines, now);
  return line ? { line, last } : null;
}

/** payNow() from what is kept: the jobs of «Il tuo CV» and the pay written for them */
export function todaysPay(experiences: readonly CvExperience[], pay: readonly PayRow[], now = thisMonth()): PayNow | null {
  const { jobs, unread } = readJobs(experiences, now);
  return payNow(jobs, unread, payLines(jobs, pay), now);
}

export interface Growth {
  /** From the first pay to today's, on 40 hours: in all, and compounded a year */
  total: number;
  yearly: number;
  /** The same beyond prices; null when the first pay is of before 1996 */
  real: { total: number; yearly: number } | null;
  first: PayLine;
  now: PayNow;
  /** Up to today, or to the end of the last job: prices went on rising after the last raise */
  to: Month;
  estimated: boolean;
  scaled: boolean;
}

export interface CareerSummary {
  /** Months of work, those of two jobs at once counted once */
  months: number;
  about: boolean;
  companies: number;
  growth: Growth | null;
}

export function summary(jobs: readonly CareerJob[], unread: readonly UnreadJob[], lines: readonly PayLine[], now = thisMonth()): CareerSummary {
  let months = 0;
  let reached = 0;
  for (const j of jobs) {
    months += Math.max(0, j.end - Math.max(j.start, reached));
    reached = Math.max(reached, j.end);
  }
  return {
    months, about: jobs.some((j) => j.about), companies: new Set(jobs.map((j) => agencyKey(j.employer)).filter(Boolean)).size,
    growth: growthOf(lines, payNow(jobs, unread, lines, now), now),
  };
}

function growthOf(lines: readonly PayLine[], today: PayNow | null, now: Month): Growth | null {
  const first = lines.reduce<PayLine | undefined>((a, b) => (a && a.start <= b.start ? a : b), undefined);
  if (!first || !today || first === today.line) return null;
  const to = today.last ? today.line.job.end - 1 : now;
  const months = to - first.start;
  if (months < 12) return null;
  const ratio = today.line.full / first.full;
  const [old, new_] = [pricesAt(first.start), pricesAt(to)];
  const aYear = (r: number) => r ** (12 / months) - 1;
  const real = old && new_ ? ratio / (new_ / old) : null;
  return {
    total: ratio - 1, yearly: aYear(ratio), real: real === null ? null : { total: real - 1, yearly: aYear(real) }, first, now: today, to,
    estimated: first.estimated || today.line.estimated, scaled: first.row.hours !== FULL_TIME || today.line.row.hours !== FULL_TIME,
  };
}

// ---- In words -------------------------------------------------------------------------------------

/** «22.000 €» */
export const money = (n: number) => `${euro(n)} €`;
/** An amount as it was written, its cents too: read again by the form, it is still the same */
export const written = (n: number) => n.toLocaleString('it-IT', { useGrouping: 'always', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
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

/** «da marzo 2015 a oggi», «da marzo 2015 a giugno 2024, fine dell'ultimo lavoro» */
export const growthWhen = ({ first, now }: Pick<Growth, 'first' | 'now'>): string =>
  `da ${monthName(first.start)} ${now.last ? `${until(now.line.job.to)}, fine dell'ultimo lavoro` : 'a oggi'}`;

// ---- A posting's pay beside today's ----------------------------------------------------------------

export interface PayGap {
  /** «+180 € al mese rispetto a oggi», with its hours when they aren't the same */
  text: string;
  /** How it is counted */
  detail: string;
  estimated: boolean;
}

/** Both sides on 13 payments, so contracts with 13 and with 14 compare */
const GAP_PAYMENTS = 13;
const inWords = (hours: number) => hours.toLocaleString('it-IT');

/** How much more or less a posting leaves in hand than the pay of today, or the last one; null without a pay on both sides */
export function payGap(job: PayInput & { pay: PayView | null }, now: PayNow | null): PayGap | null {
  const offer = yearlyOffer(job);
  if (!offer || !now) return null;
  const { net, hours: mine } = now.line.row;
  const today = (net ? net.monthly * net.payments : netYearly(now.line.gross)) / GAP_PAYMENTS;
  const [lo, hi] = offer.net.map((n) => round(n / GAP_PAYMENTS - today)) as [number, number];
  const signed = (n: number) => n.toLocaleString('it-IT', { signDisplay: 'exceptZero', useGrouping: 'always' });
  const more = lo === hi ? signed(lo) : `tra ${signed(lo)} e ${signed(hi)}`;
  const hours = offer.hours !== null ? (offer.hours !== mine ? `, con ${inWords(offer.hours)} ore invece di ${inWords(mine)}` : '')
    : !offer.partTime && mine !== FULL_TIME ? `, contando ${FULL_TIME} ore: ${now.last ? 'prima ne facevi' : 'oggi ne fai'} ${inWords(mine)}` : '';
  const offered = [...new Set(offer.net.map((n) => euro(round(n / GAP_PAYMENTS))))].join('–');
  return {
    text: `${lo === 0 && hi === 0 ? `come ${now.last ? 'il tuo ultimo stipendio' : 'oggi'}`
      : `${more} € al mese rispetto ${now.last ? 'al tuo ultimo stipendio' : 'a oggi'}`}${hours}`,
    detail: `Netto al mese, contato su ${GAP_PAYMENTS} mensilità: circa ${offered} € contro ${euro(round(today))} € ${now.last ? "dell'ultimo stipendio" : 'di oggi'}, scritto in «La mia carriera».${
      offer.unsaid ? " L'annuncio non dice se la cifra è lorda o netta: qui è letta come lorda." : ''} Non cambia il punteggio.`,
    estimated: offer.estimated || now.line.estimated,
  };
}

// ---- The average ----------------------------------------------------------------------------------

/** The average yearly gross of a group of jobs and an age: as published, and brought to today's prices */
export function average(group: OccupationGroup, age: AgeBand | null, year: number): { published: number; today: number } {
  const published = AVERAGES[group][age ?? 'TOTAL'];
  const months = PRICES.slice((year - 1996) * 12, (year - 1995) * 12);
  // To one decimal, as Eurostat gives the year's figure
  const then = Math.round(months.reduce((a, b) => a + b, 0) / 12 * 10) / 10;
  return { published, today: Math.round(published * PRICES.at(-1)! / then) };
}

const GROUP_WORDS: Record<OccupationGroup, RegExp> = {
  OC1: /\b(?:diret(?:tor|tric)e generale|dirigent)/,
  OC2: /\b(?:infermier|avvocat|ingegner|architett|insegnant|programmat(?:or|ric)|sviluppat(?:or|ric))|^medic[oa]\b/,
  OC3: /\b(?:geometr[ai]\b|ragionier|perit[oa]\b|agente immobiliare)/,
  OC4: /\b(?:impiegat|segretari|receptionist|centralin|data entry)/,
  OC5: /\b(?:commess|cassier|camerier|barist|cuoc|parrucchier|estetist|oss\b)/,
  OC6: /\b(?:giardinier|allevat(?:or|ric))/,
  OC7: /\b(?:elettricist|idraulic|meccanic|falegnam|murat(?:or|ric)|saldat(?:or|ric))/,
  OC8: /\b(?:autist|camionist|mulettist)/,
  OC9: /\b(?:pulizi|lavapiatt|facchin|bracciant)/,
};

/** The group a role's words say; null when none or two do («Magazziniere/a» and «Contabile» are in two of them) */
export function groupOf(role: string): OccupationGroup | null {
  const text = role.toLowerCase().trim();
  const found = (Object.keys(GROUP_WORDS) as OccupationGroup[]).filter((g) => GROUP_WORDS[g].test(text));
  return found.length === 1 ? found[0]! : null;
}
