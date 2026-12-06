import { BENEFITS, CONTRACT_KINDS, LANGUAGE_LEVELS, LANGUAGES, normalizeLevel, WORK_MODES } from '../../../shared/pay.ts';
import type { JobFacts, Language, LanguageLevel, LanguageNeed, PayAmount } from '../../../shared/types.ts';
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
- contract: the contract type stated, one of ${CONTRACT_KINDS.join(', ')} ("a tempo indeterminato" → indeterminato,
  "a tempo determinato", "6 mesi", "stagionale" → determinato, "tirocinio" → stage); apprendistato only when the posting
  says "apprendistato".
- weeklyHours: hours per week when stated (e.g. "part-time 24 ore" → 24).
- workMode: sede (on site), ibrido (hybrid) or remoto (fully remote), only when stated.
- experienceYears: minimum years of experience asked ("esperienza di almeno 2 anni" → 2, "anche senza esperienza" → 0).
- benefits: perks the posting names word for word, mapped to the allowed list. Each must be written in the posting:
  "Buoni pasto" is not "Mensa"; a bonus counts only when the posting mentions a bonus or prize. When unsure, leave it out.
- employer: the name of the business that will hire, only as written in the description. The Company field can be a
  staffing agency, a recruiter or the site that published the posting: use it only when the description confirms it
  is the business hiring. null when the description doesn't name the employer.
- employerAbout: when the employer is not named, what the description says about it, in Italian, at most 8 words,
  starting with a small letter (place names keep their capital) ("negozio di abbigliamento nel centro di Lecco", "caffetteria a Bergamo", "azienda metalmeccanica cliente");
  else null.
- intermediary: true when Company publishes for another business (an agency, "per azienda cliente", "per conto di",
  or the description presents a different business than Company; OTHER POSTINGS of Company for very different
  businesses also suggest it); false when Company itself hires; null when unclear.
- languages: the languages the posting asks the candidate to speak or write (Italian too, when it asks for it), each
  once, in the posting's order; empty when it asks for none (a posting written in English asks for English only when it
  says so). lang: one of ${LANGUAGES.join(', ')} (other languages left out). level: base (A1-A2, "scolastico", basic),
  buono (B1-B2, "buono", "discreto", good), ottimo (C1-C2, "fluente", "ottimo", "avanzato", fluent, advanced),
  madrelingua (native), null when not said. plus: true when it is only welcome ("gradito", "preferibile", "è un plus",
  nice to have), false when required.
Reply with JSON only.`;

/**
 * Facts read with an older prompt are read again (2-3: employer, intermediary; 4: the contract, which the grammar
 * turned from "a tempo indeterminato" into the only value starting with "a", "apprendistato"; 5: the languages, #212)
 */
export const FACTS_VERSION = 5;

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
    employer: nullable({ type: 'string', maxLength: 80 }),
    employerAbout: nullable({ type: 'string', maxLength: 100 }),
    intermediary: nullable({ type: 'boolean' }),
    // Last: written before the employer, this list changed how the model read it (the eval's scam-agency-ok)
    languages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lang: { type: 'string', enum: LANGUAGES },
          level: nullable({ type: 'string', enum: LANGUAGE_LEVELS }),
          plus: { type: 'boolean' },
        },
        required: ['lang', 'level', 'plus'],
      },
      maxItems: 4,
    },
  },
  required: [
    'pay', 'ccnl', 'level', 'contract', 'weeklyHours', 'workMode', 'experienceYears', 'benefits', 'employer', 'employerAbout',
    'intermediary', 'languages',
  ],
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * `others`: titles of other recent postings by the same company; `forOthers`: the company publishes
 * for other businesses (many postings that never name it), so it isn't the employer
 */
export async function extractFacts(job: JobRow, others: string[] = [], forOthers = false): Promise<JobFacts> {
  const user = `Title: ${job.title}
Company: ${job.company ?? 'n/a'}
Contract: ${job.contract ?? 'n/a'}
Description:
${clip(job.description ?? '', 5000)}
${others.length ? `\nOTHER POSTINGS of ${job.company} in the last weeks:\n${others.slice(0, 8).map((t) => `- ${t}`).join('\n')}` : ''}
${forOthers ? `\nNOTE: ${job.company} publishes many postings for different businesses and never names itself in them: it is a recruiter or job site, not the employer (intermediary: true). Describe the employer from the first sentence.` : ''}`;
  const raw = await askJson<Partial<JobFacts>>(SYSTEM, user, 'job_facts', SCHEMA, 500);
  const facts = cleanFacts(raw, `${job.title}\n${job.contract ?? ''}\n${job.description ?? ''}`, job.company);
  if (forOthers && !facts.employer) facts.intermediary = true;
  return facts;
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

/** Words that must appear in the posting for a language to count (small models add English to many postings) */
const LANGUAGE_EVIDENCE: Record<Language, RegExp> = {
  it: /italian/i,
  en: /ingles|english/i,
  de: /tedesc|german|deutsch/i,
  fr: /frances|french|fran[cç]ais/i,
  es: /spagnol|spanish|espa[nñ]ol|castellan/i,
  pt: /portoghes|portugu/i,
  nl: /oland|dutch|nederland|fiamming/i,
  ru: /russ/i,
  zh: /cines|chinese|mandarin/i,
  ar: /arab/i,
};

/** The words that state a level; a CEFR code only when it isn't a driving licence («patente C1») */
const LEVEL_WORDS: [LanguageLevel, RegExp][] = [
  ['madrelingua', /madrelingua|mother tongue|native/gi],
  ['ottimo', /ottim|fluent|avanzat|eccellent|perfett|advanced|proficien|(?<!patente )\bc[12]\b/gi],
  ['buono', /\bbuon[ao]?\b|discret|\bgood\b|intermediate|(?<!patente )\bb[12]\b/gi],
  ['base', /\bbase\b|basic|scolastic|elementar|\ba[12]\b/gi],
];

/**
 * The level the posting writes next to a language, when it names one: the level word nearest to the language in the
 * same clause (between commas). «Ottima conoscenza del tedesco» is ottimo whatever the model wrote; «Excel buono e
 * inglese base» gives English base; «inglese e tedesco fluenti» both ottimo
 */
function statedLevel(lang: Language, text: string): LanguageLevel | null {
  for (const clause of text.split(/[,;.\n•]+/)) {
    const at = clause.search(LANGUAGE_EVIDENCE[lang]);
    if (at < 0) continue;
    let best: { level: LanguageLevel; distance: number } | null = null;
    for (const [level, re] of LEVEL_WORDS) {
      for (const m of clause.matchAll(re)) {
        const distance = Math.abs(m.index - at);
        if (!best || distance < best.distance) best = { level, distance };
      }
    }
    if (best) return best.level;
  }
  return null;
}

/** The languages asked: each once, from the list, written in the posting */
function cleanLanguages(raw: unknown, text: string): LanguageNeed[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<Language>();
  const out: LanguageNeed[] = [];
  for (const item of raw as Partial<LanguageNeed>[]) {
    const lang = item?.lang;
    if (!lang || !LANGUAGES.includes(lang) || seen.has(lang) || !LANGUAGE_EVIDENCE[lang].test(text)) continue;
    seen.add(lang);
    out.push({
      lang,
      level: statedLevel(lang, text) ?? (item.level && LANGUAGE_LEVELS.includes(item.level) ? item.level : null),
      plus: item.plus === true,
    });
  }
  return out.slice(0, 4);
}

/**
 * Words that must appear in the posting for a contract type to count: the grammar forces one of the listed values
 * once the model starts writing, so "a tempo indeterminato" came out as "apprendistato" (and an apprenticeship is
 * blocking from 30 years of age)
 */
const CONTRACT_EVIDENCE: Record<(typeof CONTRACT_KINDS)[number], RegExp> = {
  indeterminato: /indeterminat|\bstabile\b|assunzione diretta/i,
  determinato: /\bdeterminat|\d+\s*mesi|stagional|sostituzione|maternit|a termine|\btd\b/i,
  apprendistato: /apprendist/i,
  stage: /\bstage\b|tirocin|internship/i,
  somministrazione: /somministr|interinal|tramite agenzia/i,
  collaborazione: /collaborazion|co\.?co\.?|occasional/i,
  'partita-iva': /partita\s*iva|p\.?\s?iva|freelance|libero professionist/i,
};

/** The grammar shapes the answer; checked again in case the server ignored it */
export function cleanFacts(raw: Partial<JobFacts>, text: string, company?: string | null): JobFacts {
  const int = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null;
  const pick = <T extends string>(v: unknown, list: readonly T[]) => (list.includes(v as T) ? (v as T) : null);
  const contract = pick(raw.contract, CONTRACT_KINDS);
  return {
    pay: cleanPay(raw.pay),
    ccnl: typeof raw.ccnl === 'string' && !/^(n\/?a|none|null|-*)$/i.test(raw.ccnl.trim()) ? raw.ccnl.trim().slice(0, 40) : null,
    level: normalizeLevel(raw.level),
    contract: contract && CONTRACT_EVIDENCE[contract].test(text) ? contract : null,
    weeklyHours: int(raw.weeklyHours, 1, 48),
    workMode: pick(raw.workMode, WORK_MODES),
    experienceYears: int(raw.experienceYears, 0, 20),
    languages: cleanLanguages(raw.languages, text),
    benefits: [...new Set(raw.benefits ?? [])].filter(
      (b) => (BENEFITS as readonly string[]).includes(b) && BENEFIT_EVIDENCE[b as (typeof BENEFITS)[number]].test(text),
    ),
    ...employerFacts(raw, text, company),
  };
}

const NONE = /^(n\/?a|none|null|non indicat\w*|sconosciut\w*|-*)$/i;
const squash = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** The employer must be written in the posting (small models fill in the Company field or invent one) */
function employerFacts(raw: Partial<JobFacts>, text: string, company?: string | null): Pick<JobFacts, 'employer' | 'employerAbout' | 'intermediary'> {
  const name = typeof raw.employer === 'string' && !NONE.test(raw.employer.trim()) ? raw.employer.trim().slice(0, 80) : null;
  const written = name !== null && squash(text).includes(squash(name)) && squash(name).length >= 3;
  const about = typeof raw.employerAbout === 'string' && !NONE.test(raw.employerAbout.trim())
    ? raw.employerAbout.trim().replace(/[.;]+$/, '').slice(0, 100) : null;
  const employer = written ? name : null;
  return {
    employer,
    employerAbout: employer ? null : about,
    intermediary: typeof raw.intermediary === 'boolean'
      ? raw.intermediary && !(employer && company && squash(company).includes(squash(employer)))
      : null,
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
