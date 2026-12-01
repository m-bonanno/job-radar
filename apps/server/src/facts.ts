import { BENEFITS, CONTRACT_KINDS, normalizeLevel, WORK_MODES } from '../../../shared/pay.ts';
import type { JobFacts, PayAmount } from '../../../shared/types.ts';
import type { JobRow } from './db.ts';
import { askJson } from './scorer.ts';

// Details stated in a posting (pay, CCNL, contract, hours, perks), read once per job by the
// local LLM. Separate from scoring: they don't depend on the profile, and the score prompt stays as it is.

const SYSTEM = `You read one Italian job posting and copy out facts it states explicitly. Never guess or infer:
when the posting doesn't say something, use null (or an empty list).
- pay: only an amount of money the posting itself states for this job (not bonuses alone, not a company's turnover).
  min and max in euro (same value when there is one figure; "1.200" means 1200); period: year, month, day or hour;
  net true for "netto/netti", false for "lordo/lordi/RAL", null when not said.
- ccnl: the collective agreement named in the posting, short, e.g. "Commercio", "Studi professionali", "Metalmeccanico", "Turismo".
- level: the CCNL level as written, short: "4° livello" → "4", "3° super" → "3S", "D1" → "D1", "quadro" → "Q".
- contract: the contract type stated.
- weeklyHours: hours per week when stated (e.g. "part-time 24 ore" → 24).
- workMode: sede (on site), ibrido (hybrid) or remoto (fully remote), only when stated.
- experienceYears: minimum years of experience asked ("esperienza di almeno 2 anni" → 2, "anche senza esperienza" → 0).
- benefits: perks the posting names word for word, mapped to the allowed list. Each must be written in the posting:
  "Buoni pasto" is not "Mensa"; a bonus counts only when the posting mentions a bonus or prize. When unsure, leave it out.
Reply with JSON only.`;

const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });

const SCHEMA = {
  type: 'object',
  properties: {
    pay: nullable({
      type: 'object',
      properties: {
        min: { type: 'number' },
        max: { type: 'number' },
        period: { type: 'string', enum: ['year', 'month', 'day', 'hour'] },
        net: nullable({ type: 'boolean' }),
      },
      required: ['min', 'max', 'period', 'net'],
    }),
    ccnl: nullable({ type: 'string', maxLength: 40 }),
    level: nullable({ type: 'string', maxLength: 12 }),
    contract: nullable({ type: 'string', enum: CONTRACT_KINDS }),
    weeklyHours: nullable({ type: 'integer', minimum: 1, maximum: 48 }),
    workMode: nullable({ type: 'string', enum: WORK_MODES }),
    experienceYears: nullable({ type: 'integer', minimum: 0, maximum: 20 }),
    benefits: { type: 'array', items: { type: 'string', enum: BENEFITS }, maxItems: 6 },
  },
  required: ['pay', 'ccnl', 'level', 'contract', 'weeklyHours', 'workMode', 'experienceYears', 'benefits'],
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export async function extractFacts(job: JobRow): Promise<JobFacts> {
  const user = `Title: ${job.title}
Company: ${job.company ?? 'n/a'}
Contract: ${job.contract ?? 'n/a'}
Description:
${clip(job.description ?? '', 5000)}`;
  const raw = await askJson<Partial<JobFacts>>(SYSTEM, user, 'job_facts', SCHEMA, 400);
  return cleanFacts(raw, `${job.title}\n${job.description ?? ''}`);
}

/** Words that must appear in the posting for a perk to count (small models add perks that aren't there) */
const BENEFIT_EVIDENCE: Record<(typeof BENEFITS)[number], RegExp> = {
  'Buoni pasto': /buon[io][\s-]*pasto|ticket restaurant|buoni mensa/i,
  'Mensa': /mensa/i,
  'Welfare aziendale': /welfare/i,
  'Assicurazione sanitaria': /sanitari|assicurazion/i,
  'Premi e bonus': /premi|bonus|incentiv/i,
  'Auto aziendale': /auto(vettura)? aziendale|auto in uso|vettura aziendale/i,
  'Telefono aziendale': /telefono|cellulare|smartphone/i,
  'Formazione pagata': /formazion|corsi/i,
  'Sconti dipendenti': /scont|convenzion/i,
  'Alloggio': /alloggio|vitto/i,
  'Orario flessibile': /flessibil/i,
  'Smart working': /smart[\s-]*working|lavoro agile|da remoto|ibrid/i,
};

/** The grammar shapes the answer; checked again in case the server ignored it */
function cleanFacts(raw: Partial<JobFacts>, text: string): JobFacts {
  const int = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null;
  const pick = <T extends string>(v: unknown, list: readonly T[]) => (list.includes(v as T) ? (v as T) : null);
  return {
    pay: cleanPay(raw.pay),
    ccnl: typeof raw.ccnl === 'string' && !/^(n\/?a|none|null|-*)$/i.test(raw.ccnl.trim()) ? raw.ccnl.trim().slice(0, 40) : null,
    level: normalizeLevel(raw.level),
    contract: pick(raw.contract, CONTRACT_KINDS),
    weeklyHours: int(raw.weeklyHours, 1, 48),
    workMode: pick(raw.workMode, WORK_MODES),
    experienceYears: int(raw.experienceYears, 0, 20),
    benefits: [...new Set(raw.benefits ?? [])].filter(
      (b) => (BENEFITS as readonly string[]).includes(b) && BENEFIT_EVIDENCE[b as (typeof BENEFITS)[number]].test(text),
    ),
  };
}

const PAY_RANGE = { year: [3000, 200_000], month: [200, 15_000], day: [20, 1000], hour: [4, 200] } as const;

function cleanPay(p: PayAmount | null | undefined): PayAmount | null {
  if (!p || !(p.period in PAY_RANGE)) return null;
  const [lo, hi] = PAY_RANGE[p.period];
  const min = Math.min(p.min, p.max);
  const max = Math.max(p.min, p.max);
  // Out of any plausible range for the period: a misread (turnover, a phone number…)
  if (!(min >= lo && max <= hi)) return null;
  return { min, max, period: p.period, net: typeof p.net === 'boolean' ? p.net : null };
}
