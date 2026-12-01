// Pay shown on each job: read from the posting when it says it, else estimated from the CCNL
// minimums. Shared by the server (Telegram, API) and the web UI. Plain TS, no runtime deps.

import type { ContractKind, JobFacts, PayAmount, PayPeriod, PayView, WorkMode } from './types.ts';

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

/**
 * CCNL Terziario, Distribuzione e Servizi (Confcommercio): monthly gross minimum (paga base +
 * contingenza, full time, 40 h/week, 14 payments a year) by level, index 0 = quadro.
 * Tables in force from 1 November 2026; next step 1 February 2027 (update then).
 */
const COMMERCIO_MONTHLY = [3044.98, 2558.8, 2280.93, 2022.31, 1816.68, 1689.63, 1568.09, 1420.2];
const COMMERCIO_SINCE = 'novembre 2026';
const COMMERCIO_PAYMENTS = 14;
/** Payments a year assumed for other contracts (tredicesima only) */
const DEFAULT_PAYMENTS = 13;
const FULL_TIME_HOURS = 40;

/**
 * Usual CCNL Commercio level for a role (the JOB_ROLES label), used only to estimate when the
 * posting gives neither pay nor level. Roles usually under other contracts (hotels, restaurants,
 * call centres, factories) are left out: no estimate is better than a wrong one.
 */
const ROLE_LEVEL: Record<string, number> = {
  'Segretario/a': 4, 'Receptionist': 4, 'Impiegato/a amministrativo/a': 4, 'Addetto/a front office': 4,
  'Addetto/a back office': 4, 'Addetto/a accoglienza': 5, 'Centralinista': 5, 'Addetto/a inserimento dati': 5,
  'Contabile': 3, 'Customer care': 4, 'Commesso/a': 4, 'Addetto/a vendite': 4, 'Cassiere/a': 4, 'Banconista': 4,
  'Scaffalista': 5, 'Magazziniere/a': 5, 'Addetto/a logistica': 5,
};

const isCommercio = (ccnl: string | null | undefined) => !!ccnl && /commerci|terziari|distribuzion|confcommercio/i.test(ccnl);

const PERIOD_WORDS: [PayPeriod, RegExp][] = [
  ['hour', /\b(or[ae]|orari[ao]?|\/\s*h)\b/i],
  ['day', /giorn|giornalier|\/\s*gg/i],
  ['month', /mes[ei]|mensil/i],
  ['year', /ann[uo]|annual|\bral\b/i],
];

/** Euro amounts in a free-text salary ("1.200 - 1.600 €/mese", "12 €/ora", "RAL 25k") */
export function parsePay(text: string | null | undefined): PayAmount | null {
  if (!text) return null;
  const values: number[] = [];
  for (const m of text.matchAll(/(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,(\d{1,2}))?\s*(k\b)?/gi)) {
    let v = Number(m[1]!.replace(/[.\s]/g, '')) + (m[2] ? Number(`0.${m[2]}`) : 0);
    if (m[3]) v *= 1000;
    if (v > 0) values.push(v);
  }
  if (!values.length) return null;
  const min = Math.min(...values.slice(0, 2));
  const max = Math.max(...values.slice(0, 2));
  const period = PERIOD_WORDS.find(([, re]) => re.test(text))?.[0]
    // No unit: guess from the size
    ?? (max >= 8000 ? 'year' : max >= 400 ? 'month' : max >= 40 ? 'day' : 'hour');
  const net = /nett/i.test(text) ? true : /lord|\bral\b/i.test(text) ? false : null;
  return { min, max, period, net };
}

const euro = (n: number) => n.toLocaleString('it-IT', {
  useGrouping: 'always', minimumFractionDigits: n < 100 && !Number.isInteger(n) ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0,
});
const thousands = (n: number) => `${Math.round(n / 1000)}k`;
function range(min: number, max: number, fmt: (n: number) => string): string {
  const a = fmt(min);
  const b = fmt(max);
  return a === b ? a : `${a}–${b}`;
}

const PERIOD_UNIT: Record<PayPeriod, string> = { year: 'anno', month: 'mese', day: 'giorno', hour: 'ora' };
const PER_PERIOD: Record<PayPeriod, string> = { year: "all'anno", month: 'al mese', day: 'al giorno', hour: "all'ora" };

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

/** What to show about pay for a job: the posting's figure, else a CCNL estimate, else null */
export function payView(job: PayInput): PayView | null {
  const facts = job.facts;
  const hours = facts?.weeklyHours && facts.weeklyHours > 0 && facts.weeklyHours <= 48 ? facts.weeklyHours : null;
  const partTime = job.partTime || (hours !== null && hours < FULL_TIME_HOURS) || /part[\s-]?time/i.test(`${job.contract ?? ''} ${job.title ?? ''}`);
  const payments = isCommercio(facts?.ccnl) ? COMMERCIO_PAYMENTS : DEFAULT_PAYMENTS;

  const pay = facts?.pay ?? parsePay(job.salary);
  if (pay) return postedPay(pay, payments, hours);

  // Estimate: the level the posting states (Commercio only), else the usual one for the role
  const statedLevel = isCommercio(facts?.ccnl) && facts?.level !== null && facts?.level !== undefined ? facts.level : null;
  const otherCcnl = facts?.ccnl && !isCommercio(facts.ccnl);
  const level = statedLevel ?? (otherCcnl ? undefined : job.roles.map((r) => ROLE_LEVEL[r]).find((l) => l !== undefined));
  const monthly = level === undefined ? undefined : COMMERCIO_MONTHLY[level];
  if (monthly === undefined || level === undefined) return null;

  const share = hours ? hours / FULL_TIME_HOURS : 1;
  const ral = monthly * COMMERCIO_PAYMENTS * share;
  const levelName = level === 0 ? 'quadro' : `${level}° livello`;
  const basis = statedLevel !== null
    ? `il ${levelName} indicato nell'annuncio`
    : `il ${levelName}, quello tipico per ${job.roles.find((r) => ROLE_LEVEL[r] === level)?.toLowerCase()}`;
  const time = hours
    ? ` per ${hours} ore a settimana`
    : partTime ? ' a tempo pieno (per un part-time va ridotta in proporzione alle ore)' : '';
  return {
    label: `RAL ~${thousands(ral)}${partTime && !hours ? ' tempo pieno' : ''}`,
    detail: `Stima, non scritta nell'annuncio: minimo del CCNL Commercio per ${basis}${time}, `
      + `${COMMERCIO_PAYMENTS} mensilità (tabelle da ${COMMERCIO_SINCE}), cioè circa ${euro(monthly * share)} € lordi al mese.`,
    estimated: true,
    ral: [Math.round(ral), Math.round(ral)],
  };
}

function postedPay(pay: PayAmount, payments: number, hours: number | null): PayView {
  const weekly = hours ?? FULL_TIME_HOURS;
  const perYear: Record<PayPeriod, number> = { year: 1, month: payments, day: 5 * 52 * (weekly / FULL_TIME_HOURS), hour: weekly * 52 };
  const yearly: [number, number] = [Math.round(pay.min * perYear[pay.period]), Math.round(pay.max * perYear[pay.period])];
  const kind = pay.net === true ? ' netti' : pay.net === false && pay.period !== 'year' ? ' lordi' : '';

  if (pay.period === 'year') {
    return {
      label: `${pay.net ? 'Netto' : 'RAL'} ${range(pay.min, pay.max, thousands)}`,
      detail: `Indicata nell'annuncio: ${range(pay.min, pay.max, euro)} €${kind} ${PER_PERIOD.year}.`,
      estimated: false,
      ral: pay.net ? null : yearly,
    };
  }
  const assumptions = {
    month: `${payments} mensilità`,
    day: `5 giorni a settimana${hours ? `, ${hours} ore` : ''}`,
    hour: `${weekly} ore a settimana`,
  }[pay.period];
  const asRal = pay.net === true
    ? ' Sono netti: la RAL (lorda) è più alta.'
    : ` Su un anno, con ${assumptions}: circa ${range(yearly[0], yearly[1], thousands)} lordi`
      + `${pay.net === null ? ' (se le cifre sono lorde: l\'annuncio non dice se sono nette)' : ''}.`;
  return {
    label: `${range(pay.min, pay.max, euro)} €/${PERIOD_UNIT[pay.period]}${kind}`,
    detail: `Indicato nell'annuncio: ${range(pay.min, pay.max, euro)} €${kind} ${PER_PERIOD[pay.period]}.${asRal}`,
    estimated: false,
    ral: pay.net === true ? null : yearly,
  };
}
