// Pay shown on each job: read from the posting when it says it, else estimated from the CCNL
// minimums. Shared by the server (Telegram, API) and the web UI. Plain TS, no runtime deps.

import type { ContractKind, JobFacts, Language, LanguageLevel, PayAmount, PayPeriod, PayView, WorkMode } from './types.ts';

/** Perks the LLM may report (closed list, so the chips stay short and consistent) */
export const BENEFITS = [
  'Buoni pasto', 'Mensa', 'Welfare aziendale', 'Assicurazione sanitaria', 'Premi e bonus', 'Auto aziendale',
  'Telefono aziendale', 'Formazione pagata', 'Sconti dipendenti', 'Alloggio', 'Orario flessibile', 'Smart working',
] as const;

export const CONTRACT_KINDS: readonly ContractKind[] = [
  'indeterminato', 'determinato', 'apprendistato', 'stage', 'somministrazione', 'collaborazione', 'partita-iva',
];
export const CONTRACT_LABEL: Record<ContractKind, string> = {
  indeterminato: 'Tempo indeterminato',
  determinato: 'Tempo determinato',
  apprendistato: 'Apprendistato',
  stage: 'Stage / tirocinio',
  somministrazione: 'Somministrazione (agenzia)',
  collaborazione: 'Collaborazione',
  'partita-iva': 'Partita IVA',
};

export const WORK_MODES: readonly WorkMode[] = ['sede', 'ibrido', 'remoto'];
export const WORK_MODE_LABEL: Record<WorkMode, string> = { sede: 'In sede', ibrido: 'Ibrido', remoto: 'Da remoto' };
/** The languages the facts reader may name (#212) and their names, as in «Annuncio in inglese» */
export const LANGUAGES: readonly Language[] = ['it', 'en', 'de', 'fr', 'es', 'pt', 'nl', 'ru', 'zh', 'ar'];
export const LANGUAGE_NAME: Record<Language, string> = {
  it: 'italiano', en: 'inglese', de: 'tedesco', fr: 'francese', es: 'spagnolo', pt: 'portoghese', nl: 'olandese', ru: 'russo',
  zh: 'cinese', ar: 'arabo',
};
export const LANGUAGE_LEVELS: readonly LanguageLevel[] = ['base', 'buono', 'ottimo', 'madrelingua'];

/** Payments a year assumed when the contract isn't known (tredicesima only) */
const DEFAULT_PAYMENTS = 13;
const FULL_TIME_HOURS = 40;

/**
 * A collective agreement's monthly gross minimums (full time, 40 h/week, paga base plus
 * contingenza/EDR where those are separate) by level, in force from each step's date. Sources:
 * the published tables (ilccnl.it, leggeinchiaro.it, lexplain.it, money.it, dottrinalavoro.it),
 * checked in December 2026. Add the next step when it's published.
 */
interface CcnlTable {
  name: string;
  /** Matched against the CCNL named in the posting */
  match: RegExp;
  payments: number;
  steps: { from: string; label: string; levels: Record<string, number> }[];
  /**
   * Usual level for a role (a JOB_ROLES label) under this contract. Only roles where the level is
   * fairly certain: no estimate is better than a wrong one.
   */
  roles: Record<string, string>;
  /** Used for those roles even when the posting names no CCNL */
  default?: boolean;
}

const CCNL: CcnlTable[] = [
  {
    name: 'Pubblici esercizi', match: /pubblici esercizi|fipe|ristorazion/i, payments: 14, default: true,
    steps: [{
      from: '2026-06-01', label: 'giugno 2026',
      levels: { QA: 2537.97, QB: 2341.62, '1': 2107.67, '2': 1916.34, '3': 1800.73, '4': 1692.69, '5': 1580.09, '6S': 1514.82, '6': 1491.57, '7': 1390.2 },
    }],
    roles: { 'Cameriere/a': '5', 'Barista': '5', 'Aiuto cuoco/a': '5' },
  },
  {
    name: 'Turismo (alberghi)', match: /turismo|alberg|federalberghi/i, payments: 14,
    steps: [{
      from: '2026-05-01', label: 'maggio 2026',
      levels: { QA: 2491.82, QB: 2307.53, '1': 2084.71, '2': 1905.4, '3': 1797.04, '4': 1695.69, '5': 1590.27, '6S': 1529.13, '6': 1507.45, '7': 1412.6 },
    }],
    roles: {},
  },
  {
    name: 'Studi professionali', match: /studi professionali|confprofessioni/i, payments: 14,
    steps: [{
      from: '2026-12-01', label: 'dicembre 2026',
      levels: { Q: 2436.76, '1': 2156.38, '2': 1878.26, '3S': 1742.2, '3': 1726.37, '4S': 1674.1, '4': 1614.12, '5': 1502.19 },
    }],
    roles: {},
  },
  {
    name: 'Metalmeccanico industria', match: /metalmeccanic|federmeccanica/i, payments: 13,
    steps: [{
      from: '2026-06-01', label: 'giugno 2026',
      levels: { D1: 1784.94, D2: 1979.37, C1: 2022.12, C2: 2064.88, C3: 2211.43, B1: 2370.33, B2: 2542.98, B3: 2838.99, A1: 2907.01 },
    }],
    roles: {},
  },
  {
    name: 'Multiservizi', match: /multiservizi|pulizi|servizi integrati/i, payments: 14, default: true,
    steps: [{
      from: '2026-10-01', label: 'ottobre 2026',
      levels: { Q: 2337.11, '7': 2182.11, '6': 1954.56, '5': 1670.94, '4': 1572.03, '3': 1488.38, '2': 1413.5, '1': 1338.83 },
    }],
    roles: { 'Addetto/a pulizie': '2' },
  },
  // Last: "Confcommercio" also appears in the names of the tourism contracts above
  {
    name: 'Commercio', match: /commerci|terziari|distribuzion|confcommercio/i, payments: 14, default: true,
    steps: [
      {
        from: '2026-11-01', label: 'novembre 2026',
        levels: { Q: 3044.98, '1': 2558.8, '2': 2280.93, '3': 2022.31, '4': 1816.68, '5': 1689.63, '6': 1568.09, '7': 1420.2 },
      },
      {
        from: '2027-02-01', label: 'febbraio 2027',
        levels: { Q: 3114.42, '1': 2621.36, '2': 2335.06, '3': 2068.56, '4': 1856.68, '5': 1725.77, '6': 1600.54, '7': 1447.98 },
      },
    ],
    roles: {
      'Segretario/a': '4', 'Receptionist': '4', 'Impiegato/a amministrativo/a': '4', 'Addetto/a front office': '4',
      'Addetto/a back office': '4', 'Addetto/a accoglienza': '5', 'Centralinista': '5', 'Addetto/a inserimento dati': '5',
      'Contabile': '3', 'Customer care': '4', 'Commesso/a': '4', 'Addetto/a vendite': '4', 'Cassiere/a': '4',
      'Banconista': '4', 'Scaffalista': '5', 'Magazziniere/a': '5', 'Addetto/a logistica': '5',
    },
  },
];

/** The agreements of small firms («Metalmeccanica Artigianato», «… Piccola industria Confapi») have tables of their own, not here */
const SMALL_FIRMS = /artigian|piccol|confapi|\bpmi\b/i;
export const ccnlOf = (name: string | null | undefined) =>
  (name && !SMALL_FIRMS.test(name) ? CCNL.find((c) => c.match.test(name)) : undefined);

/** Words that name no contract by themselves: «CCNL del settore», «contratto nazionale vigente», the AI's «non specificato» */
const GENERIC_CCNL = new Set(['ccnl', 'contratto', 'collettivo', 'nazionale', 'di', 'del', 'della', 'lavoro', 'categoria', 'settore',
  'riferimento', 'vigente', 'in', 'vigore', 'applicato', 'applicabile', 'previsto', 'non', 'specificato', 'indicato', 'precisato',
  'dichiarato', 'menzionato', 'definito', 'presente', 'disponibile', 'nessuno', 'sconosciuto', 'da', 'definire']);
const namesCcnl = (ccnl: string) => ccnl.toLowerCase().replace(/\./g, '').trim().split(/\s+/).some((word) => !GENERIC_CCNL.has(word));
/** A contract the posting names that has no tables here («AGIDAE»): it is never swapped for the role's usual one */
const withoutTables = (ccnl: string | null | undefined) => (ccnl && !ccnlOf(ccnl) && namesCcnl(ccnl) ? ccnl : null);

/** "4° livello" -> "4", "3 super" -> "3S", "quadro" -> "Q", "D1" -> "D1"; also old numeric values */
export function normalizeLevel(level: string | number | null | undefined): string | null {
  if (level === null || level === undefined) return null;
  const s = String(level).toUpperCase().replace(/LIVELLO|LIV\.?|°|º/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (/^QUADRO( A)?$/.test(s)) return 'Q';
  if (s === '0') return 'Q';
  const m = /^(Q[AB]?|[A-D]\d|\d)\s*(S|SUPER)?$/.exec(s);
  return m ? `${m[1]}${m[2] ? 'S' : ''}` : null;
}

/** Shown name of a level: "4° livello", "3° super", "livello D1", "quadro" */
export function levelName(level: string): string {
  if (/^Q/.test(level)) return level === 'Q' ? 'quadro' : `quadro ${level.slice(1)}`;
  const m = /^(\d)(S?)$/.exec(level);
  return m ? `${m[1]}° ${m[2] ? 'super' : 'livello'}` : `livello ${level}`;
}

/** The step in force today */
function currentStep(c: CcnlTable, today = new Date().toISOString().slice(0, 10)) {
  return [...c.steps].reverse().find((s) => s.from <= today) ?? c.steps[0]!;
}

const PERIOD_WORDS: [PayPeriod, RegExp][] = [
  ['hour', /\b(or[ae]|orari[ao]?|\/\s*h)\b/i],
  ['day', /giorn|giornalier|\/\s*gg/i],
  ['month', /mes[ei]|mensil/i],
  ['year', /ann[uo]|annual|\bral\b/i],
];

/** The figures a pay can have, in euro: outside them it is a misread (turnover, a phone number, «ticket 8 €»…) */
export const PAY_RANGE: Record<PayPeriod, readonly [number, number]> = {
  year: [3000, 200_000], month: [200, 15_000], week: [50, 4000], day: [20, 1000], hour: [4, 200],
};

/** Euro amounts in a free-text salary ("1.200 - 1.600 €/mese", "9.50 €/ora", "RAL 20-25k"); null when it can't be told */
export function parsePay(salary: string | null | undefined): PayAmount | null {
  if (!salary || /\b(?:CHF|USD|GBP|franchi)\b|[$£]/i.test(salary)) return null;
  const text = salary
    // «14 mensilità», «40 ore settimanali», «4 ore al giorno»: figures that are no pay (but «€ 10 h» is one)
    .replace(/(?<!(?:^|[^\d\s])\s*(?:€|euro)\s*|[\d.,])\b\d+(?:[.,]\d+)?\s*(?:mensilit\S*|(?:h|ore)\b(?:[^\d€]{0,8}(?:settiman|giorn)\S*)?)/gi, ' ')
    // «20-25k»: both ends
    .replace(/(?<![\d.])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:-|–|\/|a)\s*(?=\d+(?:,\d+)?\s*(?:k|mila)\b)/gi, '$1k-');
  const values: number[] = [];
  for (const m of text.matchAll(/(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:[.,](\d{1,2})(?!\d))?\s*(k\b|mila\b)?/gi)) {
    let v = Number(m[1]!.replace(/[.\s]/g, '')) + (m[2] ? Number(`0.${m[2]}`) : 0);
    if (m[3]) v *= 1000;
    if (v > 0) values.push(v);
  }
  if (!values.length) return null;
  // «400 € a settimana», not «1.400 €, settimana corta»
  const weekly = /(?:\d|€|euro|lord\w*|nett\w*)\s*(?:\/|a|alla|la|per|ogni)?\s*settiman\w*(?!\w|\s+(?:cort|lung|lavorativ))/i.test(text);
  const min = Math.min(...values.slice(0, 2));
  const max = Math.max(...values.slice(0, 2));
  const period = weekly ? 'week' : PERIOD_WORDS.find(([, re]) => re.test(text))?.[0]
    // No unit: guess from the size
    ?? (max >= 8000 ? 'year' : max >= 400 ? 'month' : max >= 40 ? 'day' : 'hour');
  // One low pay is read: the card warns of it («sotto il minimo»). Low beside one much higher, it is something else
  if ((min < PAY_RANGE[period][0] && max > 5 * min) || max > PAY_RANGE[period][1]) return null;
  const net = /nett/i.test(text) ? true : /lord|\bral\b/i.test(text) ? false : null;
  return { min, max, period, net };
}

export const euro = (n: number) => n.toLocaleString('it-IT', {
  useGrouping: 'always', minimumFractionDigits: n < 100 && !Number.isInteger(n) ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0,
});
/** 25.000, for a yearly amount shown to people who don't use "RAL 25k" */
const roundThousands = (n: number) => euro(Math.round(n / 1000) * 1000);
/** The yearly gross in figures, the same at the top of the open posting and in «Tutti i dati»: an estimate rounded, the posting's own as written */
export const yearlyText = ([lo, hi]: readonly [number, number], estimated: boolean) => range(lo, hi, estimated ? roundThousands : euro);
function range(min: number, max: number, fmt: (n: number) => string): string {
  const a = fmt(min);
  const b = fmt(max);
  return a === b ? a : `${a}–${b}`;
}

const PERIOD_UNIT: Record<PayPeriod, string> = { year: 'anno', month: 'mese', week: 'settimana', day: 'giorno', hour: 'ora' };
const PER_PERIOD: Record<PayPeriod, string> = { year: "all'anno", month: 'al mese', week: 'a settimana', day: 'al giorno', hour: "all'ora" };

// ---- Estimated take-home pay (netto in busta paga) ------------------------------------------------

/** Whose rules netYearly() follows */
export const TAX_YEAR = 2026;

/**
 * Yearly take-home pay of a private-sector employee from the yearly gross (RAL), 2026 rules, no
 * dependants, average local surcharges. An estimate: the real payslip also depends on the region,
 * the town, family and other income. Sources: Legge di Bilancio 2025 and 2026 (IRPEF 23/33/43%,
 * art. 13 TUIR deductions, the cuneo fiscale's exempt sum and extra deduction), INPS 9.19%.
 */
export function netYearly(ral: number, apprentice = false): number {
  if (!(ral > 0)) return 0;
  const inps = ral * (apprentice ? 0.0584 : 0.0919);
  const income = ral - inps;
  // IRPEF by brackets (2026: the middle one went from 35% to 33%)
  const gross = Math.min(income, 28_000) * 0.23
    + Math.max(0, Math.min(income, 50_000) - 28_000) * 0.33
    + Math.max(0, income - 50_000) * 0.43;
  // Deduction for employees (art. 13 TUIR)
  const deduction = income <= 15_000 ? 1955
    : income <= 28_000 ? 1910 + 1190 * ((28_000 - income) / 13_000)
    : income <= 50_000 ? 1910 * ((50_000 - income) / 22_000)
    : 0;
  // Cuneo fiscale: up to 20,000 an exempt sum paid on top; 20,000-40,000 an extra deduction
  const exempt = income <= 8_500 ? income * 0.071 : income <= 15_000 ? income * 0.053 : income <= 20_000 ? income * 0.048 : 0;
  const extra = income > 20_000 && income <= 32_000 ? 1000 : income > 32_000 && income < 40_000 ? 1000 * ((40_000 - income) / 8_000) : 0;
  const irpef = Math.max(0, gross - deduction - extra);
  // Trattamento integrativo: 1,200 a year up to 15,000 when the tax exceeds the deduction less 75
  const integrativo = income <= 15_000 && gross > deduction - 75 ? 1200 : 0;
  // Regional and town surcharges: about 2% on average, only when some IRPEF is due
  const surcharges = irpef > 0 ? income * 0.02 : 0;
  return income - irpef - surcharges + exempt + integrativo;
}

/**
 * The yearly gross whose take-home pay is nearest to `yearlyNet`, in steps of 10 €, the lowest when two are: tried one by
 * one, so no formula has to follow netYearly(). With the rules of 2026 the net jumps by about 1,200 € a year near a gross
 * of 9,000 and by a few near others: no gross gives a net in the jump
 */
export function grossFromNet(yearlyNet: number): number {
  let best = 0;
  let off = Infinity;
  // Never less than 45% of the gross is taken home: past this no gross gives so little
  for (let gross = 10; gross <= yearlyNet / 0.45 + 10; gross += 10) {
    const d = Math.abs(netYearly(gross) - yearlyNet);
    if (d < off) [best, off] = [gross, d];
  }
  return best;
}

const NET_ASSUMPTIONS = 'dipendente privato, nessun familiare a carico, addizionali regionale e comunale medie (circa 2%)';

function withNet(view: Omit<PayView, 'netMonthly' | 'netDetail'>, payments: number, apprentice: boolean, ifGross: boolean): PayView {
  if (!view.ral) return { ...view, netMonthly: null, netDetail: null };
  const [lo, hi] = view.ral.map((r) => Math.round(netYearly(r, apprentice) / payments / 10) * 10) as [number, number];
  const over12 = (r: number) => Math.round(netYearly(r, apprentice) / 12 / 10) * 10;
  return {
    ...view,
    netMonthly: [lo, hi],
    netDetail: `Stima del netto in busta paga: circa ${range(lo, hi, euro)} € in un mese normale`
      + `${payments > 12 ? `, più ${payments === 14 ? 'tredicesima e quattordicesima' : 'la tredicesima'} (${payments} mensilità): `
        + `spalmato su 12 mesi sarebbe circa ${range(over12(view.ral[0]), over12(view.ral[1]), euro)} €` : ''}`
      + `${ifGross ? '. Vale se le cifre dell\'annuncio sono lorde' : ''}. Ipotesi: ${NET_ASSUMPTIONS}`
      + `${apprentice ? ', contributi da apprendista (5,84%)' : ''}. Regole fiscali ${TAX_YEAR}.`,
  };
}

export interface PayInput {
  /** Salary field from the source (Jooble) */
  salary: string | null;
  contract?: string | null;
  title?: string;
  facts: JobFacts | null;
  /** Roles from the LLM, most specific first */
  roles: string[];
  /** Part-time according to the contract, title or description */
  partTime?: boolean;
}

/**
 * One number to sort jobs by pay: the middle of the yearly gross range the card shows (written or estimated from
 * the CCNL, so the order is the one the figures on the cards suggest); null when there is no yearly figure
 * (no pay, net pay that can't be turned into a gross one, or a part-time without its hours)
 */
export const payRank = (pay: Pick<PayView, 'ral'> | null): number | null => (pay?.ral ? (pay.ral[0] + pay.ral[1]) / 2 : null);

/** The pay the posting writes (read by the AI, else the source's salary field), null when it doesn't */
export const writtenPay = (job: Pick<PayInput, 'salary' | 'facts'>): PayAmount | null => job.facts?.pay ?? parsePay(job.salary);

/** The hours a week the posting gives, when they can be a week's */
const hoursOf = (facts: JobFacts | null): number | null =>
  (facts?.weeklyHours && facts.weeklyHours > 0 && facts.weeklyHours <= 48 ? facts.weeklyHours : null);

const isPartTime = (job: PayInput, hours: number | null): boolean => Boolean(job.partTime || (hours !== null && hours < FULL_TIME_HOURS)
  || /part[\s-]?time/i.test(`${job.contract ?? ''} ${job.title ?? ''}`));

/** A part-time without its hours whose pay counts a full week (an estimate, a pay by the day or the hour): no yearly figure */
const countsFullWeek = (job: PayInput, hours: number | null, pay: PayAmount | null): boolean =>
  !hours && isPartTime(job, hours) && (!pay || pay.period === 'day' || pay.period === 'hour');

/** How many times a year a pay comes, by what it is for */
function timesAYear(payments: number, hours: number | null): Record<PayPeriod, number> {
  const weekly = hours ?? FULL_TIME_HOURS;
  return { year: 1, month: payments, week: 52, day: 5 * 52 * (weekly / FULL_TIME_HOURS), hour: weekly * 52 };
}

/** Contracts the CCNL minimum doesn't apply to as it is: a traineeship's allowance, an apprentice's share, self-employment */
const NO_MINIMUM: readonly (ContractKind | null | undefined)[] = ['stage', 'apprendistato', 'collaborazione', 'partita-iva'];
/** Below the minimum only by more than this: a posting rounding «1.400» against 1.420 isn't flagged */
const MINIMUM_MARGIN = 0.97;
/** Hours in a month at 40 a week: a cautious divisor (the agreements' own, 168 or 172, give a higher hourly minimum) */
const HOURS_A_MONTH = (FULL_TIME_HOURS * 52) / 12;
/** Working days in a month, the usual divisor for a daily pay */
const DAYS_A_MONTH = 26;
const CCNL_WORDS = 'Il CCNL è il contratto nazionale che fissa la paga minima di ogni livello: al colloquio chiedi quale '
  + 'contratto e quale livello applicano.';

/** The lowest level of a table: the minimum no employee under it is paid less than */
function lowestLevel(levels: Record<string, number>): string {
  return Object.entries(levels).sort((a, b) => a[1] - b[1])[0]![0];
}

/**
 * Is the pay a posting writes below the national agreement's minimum (#266)? The agreement it names, else the one
 * usually applied to its role; the level it names, else the lowest of that agreement, so that a doubt never flags.
 * A figure not said to be net or gross is flagged only when it is below even the minimum's take-home. Not for
 * traineeships, apprenticeships and self-employment, nor for a part-time whose hours aren't said
 */
export function belowMinimum(job: PayInput): string | undefined {
  const pay = writtenPay(job);
  const facts = job.facts;
  if (!pay || NO_MINIMUM.includes(facts?.contract)) return undefined;
  const hours = hoursOf(facts);
  const partTime = isPartTime(job, hours);
  if (partTime && !hours && pay.period !== 'hour') return undefined;

  const stated = ccnlOf(facts?.ccnl);
  if (withoutTables(facts?.ccnl)) return undefined;
  const role = stated ? undefined : job.roles.find((r) => CCNL.some((c) => c.default && c.roles[r]));
  const table = stated ?? (role ? CCNL.find((c) => c.default && c.roles[role]) : undefined);
  if (!table) return undefined;
  const step = currentStep(table);
  const statedLevel = stated ? normalizeLevel(facts?.level) : null;
  const level = statedLevel && step.levels[statedLevel] !== undefined ? statedLevel : lowestLevel(step.levels);
  const monthly = step.levels[level]!;

  const share = pay.period === 'hour' ? 1 : (hours ?? FULL_TIME_HOURS) / FULL_TIME_HOURS;
  const perUnit: Record<PayPeriod, number> = {
    year: monthly * table.payments * share, month: monthly * share, week: monthly * share * 12 / 52,
    day: (monthly / DAYS_A_MONTH) * share, hour: monthly / HOURS_A_MONTH,
  };
  const gross = perUnit[pay.period];
  const yearly = monthly * table.payments * share;
  const net = gross * (netYearly(yearly) / yearly);
  const limit = pay.net === false ? gross : net;
  if (!(pay.max < limit * MINIMUM_MARGIN)) return undefined;

  const unit = PER_PERIOD[pay.period];
  const offered = `${range(pay.min, pay.max, euro)} €${pay.net === true ? ' netti' : pay.net === false ? ' lordi' : ''} ${unit}`;
  const which = level === statedLevel ? levelName(level) : `${levelName(level)}, il più basso`;
  const time = pay.period !== 'hour' && hours ? ` per ${hours} ore a settimana` : pay.period !== 'hour' ? ' a tempo pieno' : '';
  const minimum = `${euro(gross)} € lordi ${unit}${time}${pay.net === false ? '' : `, circa ${euro(net)} € netti`}`;
  return `${stated ? 'Paga sotto il minimo del contratto' : 'Probabilmente paga sotto il minimo del contratto'}: `
    + `l'annuncio offre ${offered}, ma il minimo del CCNL ${table.name}${stated ? '' : ` (quello usato di solito per ${role!.toLowerCase()})`}, `
    + `${which}, è ${minimum} (tabelle da ${step.label}). ${CCNL_WORDS}`;
}

/**
 * The most a posting's written pay leaves in hand in a normal month, for the profile's «Netto minimo» (#266): null when
 * it writes none. A figure not said to be net or gross is read as net, the higher reading: a posting never goes down
 * the list on a guess
 */
export function writtenNetMonthly(job: PayInput): number | null {
  const pay = writtenPay(job);
  if (!pay) return null;
  const facts = job.facts;
  const payments = ccnlOf(facts?.ccnl)?.payments ?? DEFAULT_PAYMENTS;
  const hours = hoursOf(facts) ?? FULL_TIME_HOURS;
  const monthly: Record<PayPeriod, number> = {
    year: pay.max / payments, month: pay.max, week: pay.max * 52 / 12, day: pay.max * DAYS_A_MONTH * (hours / FULL_TIME_HOURS),
    hour: pay.max * hours * 52 / 12,
  };
  if (pay.net !== false) return Math.round(monthly[pay.period]);
  const ral = pay.period === 'year' ? pay.max : pay.period === 'month' ? pay.max * payments : monthly[pay.period] * 12;
  return Math.round(netYearly(ral, facts?.contract === 'apprendistato') / payments);
}

/**
 * Below the profile's «Netto minimo» (#266): what the posting's written pay leaves in hand at most, when it is less;
 * null when it isn't, or the posting writes no pay, or the profile has no minimum. Such postings go after the others
 * in «Più adatti prima» (the web's list, listArchive) and say why on the card
 */
export function underMinNet(job: PayInput, minNet: number | null | undefined): number | null {
  if (!minNet) return null;
  const net = writtenNetMonthly(job);
  return net !== null && net < minNet ? net : null;
}

/** What to show about pay for a job: the posting's figure, else a CCNL estimate, else null */
export function payView(job: PayInput): PayView | null {
  const facts = job.facts;
  const hours = hoursOf(facts);
  const partTime = isPartTime(job, hours);
  const stated = ccnlOf(facts?.ccnl);
  const payments = stated?.payments ?? DEFAULT_PAYMENTS;

  const apprentice = facts?.contract === 'apprendistato';
  const pay = writtenPay(job);
  const unknown = countsFullWeek(job, hours, pay);
  if (pay) {
    const view = withNet(postedPay(pay, payments, hours, unknown), payments, apprentice, pay.net === null && pay.period !== 'year');
    const below = belowMinimum(job);
    return below ? { ...view, belowMinimum: below } : view;
  }

  // Estimate: the CCNL named in the posting (its stated level, else the role's usual one there),
  // else the contract usually applied to the role
  const statedLevel = normalizeLevel(facts?.level);
  let table: CcnlTable | undefined;
  let level: string | undefined;
  let why: string;
  if (stated) {
    table = stated;
    level = statedLevel && stated.steps[0]!.levels[statedLevel] !== undefined
      ? statedLevel : job.roles.map((r) => stated.roles[r]).find(Boolean);
    why = level === statedLevel ? "indicato nell'annuncio" : `tipico per ${job.roles.find((r) => stated.roles[r] === level)?.toLowerCase()}`;
  } else if (withoutTables(facts?.ccnl)) {
    return null;
  } else {
    const role = job.roles.find((r) => CCNL.some((c) => c.default && c.roles[r]));
    table = role ? CCNL.find((c) => c.default && c.roles[role]) : undefined;
    level = role ? table?.roles[role] : undefined;
    why = `tipico per ${role?.toLowerCase()}`;
  }
  if (!table || !level) return null;
  const step = currentStep(table);
  const monthly = step.levels[level];
  if (monthly === undefined) return null;

  const share = hours ? hours / FULL_TIME_HOURS : 1;
  const ral = monthly * table.payments * share;
  const time = hours
    ? ` per ${hours} ore a settimana`
    : partTime ? ' a tempo pieno (per un part-time va ridotta in proporzione alle ore)' : '';
  return withNet({
    label: `circa ${yearlyText([ral, ral], true)} € lordi l'anno${partTime && !hours ? ' a tempo pieno' : ''}`,
    detail: `Stima, non scritta nell'annuncio: minimo del contratto nazionale (CCNL) ${table.name} `
      + `per il ${levelName(level)} (${why})${time}, ${table.payments} mensilità (tabelle da ${step.label}), `
      + `cioè circa ${euro(monthly * share)} € lordi al mese.`,
    estimated: true,
    ral: unknown ? null : [Math.round(ral), Math.round(ral)],
  }, table.payments, apprentice, false);
}

/** What a posting leaves in hand in a year (yearlyOffer), and what it was worked out with */
export interface YearlyOffer {
  net: [number, number];
  /** Its hours a week; null when it gives none: a full week then, or its part-time's */
  hours: number | null;
  partTime: boolean;
  /** It says neither gross nor net: read as gross */
  unsaid: boolean;
  estimated: boolean;
}

/**
 * The take-home pay of a year of the pay shown for a posting, at both ends, to compare with one's own (#338). null
 * without a pay, or for a part-time without its hours whose pay counts a full week (an estimate, a pay by the day or
 * the hour)
 */
export function yearlyOffer(job: PayInput & { pay: PayView | null }): YearlyOffer | null {
  const pay = writtenPay(job);
  const hours = hoursOf(job.facts);
  const partTime = isPartTime(job, hours);
  if (!job.pay || countsFullWeek(job, hours, pay)) return null;
  const times = timesAYear(ccnlOf(job.facts?.ccnl)?.payments ?? DEFAULT_PAYMENTS, hours);
  const apprentice = job.facts?.contract === 'apprendistato';
  const net = pay?.net ? [pay.min, pay.max].map((n) => n * times[pay.period]) : job.pay.ral?.map((r) => netYearly(r, apprentice));
  if (!net) return null;
  const unsaid = pay?.net === null && pay.period !== 'year';
  return { net: net as [number, number], hours, partTime, unsaid, estimated: job.pay.estimated || unsaid };
}

function postedPay(pay: PayAmount, payments: number, hours: number | null, hoursUnknown: boolean): Omit<PayView, 'netMonthly' | 'netDetail'> {
  const weekly = hours ?? FULL_TIME_HOURS;
  const perYear = timesAYear(payments, hours);
  const yearly: [number, number] = [Math.round(pay.min * perYear[pay.period]), Math.round(pay.max * perYear[pay.period])];
  const kind = pay.net === true ? ' netti' : pay.net === false && pay.period !== 'year' ? ' lordi' : '';

  if (pay.period === 'year') {
    return {
      label: `${yearlyText(yearly, false)} € ${pay.net ? 'netti' : 'lordi'} l'anno`,
      detail: `Indicata nell'annuncio: ${range(pay.min, pay.max, euro)} €${kind} ${PER_PERIOD.year}.`,
      estimated: false,
      ral: pay.net ? null : yearly,
    };
  }
  const assumptions = {
    month: `${payments} mensilità`,
    week: '52 settimane',
    day: `5 giorni a settimana${hours ? `, ${hours} ore` : ''}`,
    hour: `${weekly} ore a settimana`,
  }[pay.period];
  const asRal = pay.net === true
    ? ' Sono netti: la RAL (lorda) è più alta.'
    : hoursUnknown ? ' È un part-time e l\'annuncio non dice di quante ore: il mese e l\'anno dipendono da quelle.'
    : ` Su un anno, con ${assumptions}: circa ${yearlyText(yearly, false)} € lordi`
      + `${pay.net === null ? ' (se le cifre sono lorde: l\'annuncio non dice se sono nette)' : ''}.`;
  return {
    label: `${range(pay.min, pay.max, euro)} €/${PERIOD_UNIT[pay.period]}${kind}`,
    detail: `Indicato nell'annuncio: ${range(pay.min, pay.max, euro)} €${kind} ${PER_PERIOD[pay.period]}.${asRal}`,
    estimated: false,
    ral: pay.net === true || hoursUnknown ? null : yearly,
  };
}

/**
 * «Cosa deve darti il contratto» in «Preparati al colloquio» (#268): the CCNL's minimum for the job, as lines to read
 * before the interview. The agreement the posting names, else the one usual for its role (said so); the level it
 * names, else the role's usual one, else the lowest (said so). Then what the law gives everyone, and what to ask
 */
export function contractLines(job: PayInput): string[] {
  const facts = job.facts;
  const law = 'Per legge: almeno 4 settimane di ferie pagate all\'anno, e un orario normale di al massimo 40 ore a settimana (D.Lgs. 66/2003).';
  const ask = 'Chiedi sempre: che contratto è e quanto dura, il periodo di prova, orari e giorni di lavoro, quando si inizia.';
  if (facts?.contract === 'stage') return ['È uno stage: non è un contratto di lavoro, ha un rimborso spese fissato dalla Regione. Chiedi quanto e per quanti mesi.', ask];
  if (facts?.contract === 'partita-iva' || facts?.contract === 'collaborazione') {
    return ['Non è un lavoro da dipendente: niente ferie pagate né tredicesima per contratto. Chiedi come e quanto pagano, e chi paga i contributi.', ask];
  }
  const stated = ccnlOf(facts?.ccnl);
  const role = stated ? job.roles.find((r) => stated.roles[r]) : job.roles.find((r) => CCNL.some((c) => c.default && c.roles[r]));
  const other = withoutTables(facts?.ccnl);
  const table = stated ?? (role && !other ? CCNL.find((c) => c.default && c.roles[role]) : undefined);
  if (!table) {
    const named = other ? `L'annuncio nomina il contratto «${other}», ma Job Radar non ha le sue tabelle: ` : 'L\'annuncio non dice il contratto nazionale (CCNL): ';
    return [`${named}chiedi quale applicano e a quale livello, e controlla la paga minima di quel livello.`, law, ask];
  }
  const step = currentStep(table);
  const statedLevel = stated ? normalizeLevel(facts?.level) : null;
  const roleLevel = role ? table.roles[role] : undefined;
  const level = statedLevel && step.levels[statedLevel] !== undefined ? statedLevel : roleLevel ?? lowestLevel(step.levels);
  const monthly = step.levels[level]!;
  const hours = facts?.weeklyHours && facts.weeklyHours > 0 && facts.weeklyHours < FULL_TIME_HOURS ? facts.weeklyHours : null;
  const gross = monthly * (hours ?? FULL_TIME_HOURS) / FULL_TIME_HOURS;
  const yearly = gross * table.payments;
  const net = gross * (netYearly(yearly, facts?.contract === 'apprendistato') / yearly);
  const which = level === statedLevel ? `${levelName(level)}, come dice l'annuncio`
    : level === roleLevel ? `${levelName(level)}, quello usato di solito per ${role!.toLowerCase()}: chiedi se è questo`
    : `${levelName(level)}, il più basso: chiedi quale applicano`;
  const lines = [
    stated ? `Contratto nazionale (CCNL): ${table.name}, come dice l'annuncio.`
      : `Contratto nazionale (CCNL): probabilmente ${table.name}, quello usato di solito per ${role!.toLowerCase()}. Chiedi quale applicano.`,
    `Livello: ${which}.`,
    `Paga minima: ${euro(gross)} € lordi al mese${hours ? ` per ${hours} ore a settimana` : ' a tempo pieno'}, circa ${euro(net)} € netti, `
      + `per ${table.payments} mensilità (${table.payments === 14 ? 'con tredicesima e quattordicesima' : 'con la tredicesima'}).`,
  ];
  if (facts?.contract === 'apprendistato') lines.push('Da apprendista la paga può partire da una parte di questo minimo e salire con il tempo: chiedi quanto, anno per anno.');
  lines.push(`Fonte: le tabelle del CCNL ${table.name} da ${step.label} (il CCNL è il contratto nazionale che fissa la paga minima di ogni livello).`, law, ask);
  return lines;
}
