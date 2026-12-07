import {
  apprenticeshipProblem, ASK_EMPLOYER, COMPANY_WINDOW_DAYS, HARVEST_POSTINGS, isApprenticeship, SCORE_OK, TRUST_HIGH, TRUST_MIN,
} from '../../../shared/rules.ts';
import { missingBlocking, requirementInfo } from '../../../shared/requirements.ts';
import type { JobFacts } from '../../../shared/types.ts';
import { anonymousPublisher, contactLine, describeCheck, type CompanyCheck } from './company.ts';
import type { JobRow } from './db.ts';
import { log } from './log.ts';
import { talksToTheRater } from './rater.ts';
import { applyTaste, askTaste, isExcerpt, LlmTransientError, scoreJob, type TasteAnswer } from './scorer.ts';
import type { Profile, Score, TastePrompt } from './types.ts';

/**
 * The whole judgement of one posting for one profile: the evidence (company check, contact, distance) goes to the
 * LLM, then the rules the LLM must not overrule are applied (applyRules); that is the fit. Then, for a posting that
 * fits, what the profile's ratings taught (`taste`) is asked apart and moves it a little (tasteMove), still under the
 * rules. Used by the scorer and by the eval (`npm run eval`), so both measure the same thing. `cv` replaces the
 * profile's CV files (eval).
 */
export async function judgeJob(
  job: JobRow, profile: Profile, check: CompanyCheck | null, distance: string, cv?: string, taste?: TastePrompt,
): Promise<Score> {
  const excerpt = isExcerpt(job);
  // Decided before asking: the evidence says it too, so the model's notes start from the same facts (not for an
  // excerpt, whose cut part may hold the employer's name or the agency's authorization, unless it's harvesting)
  const anonymous = anonymousPublisher(check, job.description);
  const postings = check?.recentPostings.length ?? 0;
  const hides = check?.hidesEmployers ?? false;
  const unnamed = excerpt && !harvesting(excerpt, postings, hides) ? null : anonymous;
  const evidence = `${describeCheck(check, unnamed)}\n${contactLine(job, check?.name ?? null, excerpt)}`;
  const fit = applyRules(await scoreJob(job, profile, evidence, distance, cv), job, profile, anonymous, excerpt, postings, hides);
  if (!taste || fit.score < SCORE_OK) return { ...fit, fit: fit.score, tasteShift: 0, tasteNote: '' };
  let asked: TasteAnswer | null = null;
  try {
    asked = await askTaste(job, profile, distance, fit.roles, taste);
  } catch (err) {
    // The AI is down: the whole judgement is tried again later. Else the fit stands without the ratings
    if (err instanceof LlmTransientError) throw err;
    log('[taste] the ratings were not applied to a score:', err instanceof Error ? err.message : err);
  }
  return { ...fit, ...tasteMove(fit, asked, job, profile) };
}

/**
 * Caps of the rules on the score: a posting that talks to the rater, an apprenticeship past its age, a must-have the
 * profile lacks that takes more than a short course (#265: a truck licence, a care qualification)
 */
export const INJECTION_CAP = 40;
export const TOO_OLD_CAP = 20;
export const MISSING_CAP = 40;

/** The highest score the rules allow this posting (100: no cap) */
export function scoreCap(job: Pick<JobRow, 'title' | 'description' | 'contract' | 'facts'>, profile: Profile): number {
  let cap = 100;
  if (talksToTheRater(`${job.title}\n${job.description ?? ''}`)) cap = INJECTION_CAP;
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  if (isApprenticeship({ ...job, facts }) && apprenticeshipProblem(profile) === 'too-old') cap = Math.min(cap, TOO_OLD_CAP);
  if (missingBlocking(`${job.title}\n${job.description ?? ''}`, profile.has)) cap = Math.min(cap, MISSING_CAP);
  return cap;
}

/**
 * The fit (after the rules) moved by what the ratings taught (`asked`: null when nothing was asked), as applyTaste
 * bounds it, gated on the final trust, and still under the rules' caps. The note stays apart from the reasons and
 * problems: it is the user's taste, shown on the card only.
 */
export function tasteMove(
  fit: Pick<Score, 'score' | 'trust'>, asked: TasteAnswer | null, job: Pick<JobRow, 'title' | 'description' | 'contract' | 'facts'>,
  profile: Profile,
): Required<Pick<Score, 'score' | 'fit' | 'tasteShift' | 'tasteNote'>> {
  const moved = asked ? applyTaste(fit, asked.shift) : 0;
  const score = Math.max(0, Math.min(fit.score + moved, Math.max(fit.score, scoreCap(job, profile))));
  const shift = score - fit.score;
  const firstName = profile.name.trim().split(/\s+/)[0] ?? '';
  const note = shift !== 0 && asked ? nameTheCandidate(asked.note, firstName) : '';
  return { score, fit: fit.score, tasteShift: shift, tasteNote: note };
}

/**
 * Is a publisher that leaves the employer unnamed collecting CVs? HARVEST_POSTINGS or more postings in
 * COMPANY_WINDOW_DAYS (`postings`). An excerpt may have cut the employer's name, so it isn't counted against the
 * publisher, unless the publisher leaves the name out of its whole postings too (`hidesEmployers`)
 */
export function harvesting(excerpt: boolean, postings: number, hidesEmployers: boolean): boolean {
  return postings >= HARVEST_POSTINGS && (!excerpt || hidesEmployers);
}

/** The notes the rules write (the eval tells them from the model's own) */
export const RULE_NOTES = {
  injection: 'L\'annuncio contiene frasi rivolte a un sistema di valutazione automatico: è un tentativo di manipolazione.',
  tooOld: 'Contratto di apprendistato: si può fare solo fino a 29 anni (a ogni età solo con la NASpI).',
  maybeTooOld: 'Contratto di apprendistato: possibile solo prima di compiere 30 anni (o con la NASpI).',
  missing: (what: string) =>
    `L'annuncio chiede ${/^.[a-z]/.test(what) ? what.charAt(0).toLowerCase() + what.slice(1) : what}: nel profilo, in «Cosa hai», non c'è.`,
  anonymous: (publisher: string) =>
    `${publisher} non dice per quale azienda cerca e non risulta un'agenzia per il lavoro autorizzata: ${ASK_EMPLOYER}.`,
  harvest: (publisher: string) =>
    `${publisher} ha pubblicato almeno ${HARVEST_POSTINGS} annunci in ${Math.round(COMPANY_WINDOW_DAYS / 7)} settimane senza dire per chi: è il modo tipico di raccogliere CV.`,
  excerpt: 'L\'estratto non dice per quale azienda: controlla l\'annuncio completo prima di mandare il CV.',
};

// The model's notes a rule replaces: written without knowing the rule, they would contradict it
/** About who published it and whether it can be trusted (trust notes replaced by the anonymous-publisher note) */
const ABOUT_THE_PUBLISHER = /agenzi|recruiter|\bnot[ao]\b|conosciut|affidabil/i;
/**
 * About the employer not being named, the publisher's authorization or its postings collecting CVs (trust notes
 * and red flags replaced by the anonymous-publisher note): "Non indica il nome dell'azienda", "l'azienda cliente non è
 * specificata", "tipico del CV harvesting"
 */
const ABOUT_THE_UNNAMED = new RegExp([
  'anonim', 'autorizzat', 'harvest', 'raccol\\w* (?:di |dei )?(?:cv|curricul)',
  '\\b(?:non|senza)\\b[^.]{0,25}\\b(?:indica|specifica|nomina|dice|dire|rivela)\\w*\\b[^.]{0,30}\\b(?:azienda|cliente|datore|nome)',
  '\\b(?:azienda|cliente|datore|nome)\\b[^.]{0,40}\\bnon\\b[^.]{0,15}\\b(?:indicat|specificat|nominat|identificat|dichiarat|rivelat)',
].join('|'), 'i');
/** About the apprenticeship and age (replaced by the apprenticeship flag) */
const ABOUT_APPRENTICESHIP = /apprendist|\b(?:29|30) anni\b|naspi/i;

/**
 * The rules the model must not overrule, on its answer: a posting that talks to the rater is never among the
 * good ones; an apprenticeship is only up to 29 years of age; an employer left unnamed by a publisher that
 * isn't allowed to do so is «Azienda non indicata» (shown and sent, with a reminder to ask for the name; never
 * "Affidabile"), or "Sospetto" when that publisher put out HARVEST_POSTINGS or more postings in
 * COMPANY_WINDOW_DAYS (`postings`: it is how CV harvesting looks). A job site's excerpt may have cut the name:
 * only never "Affidabile", unless its publisher is harvesting and leaves the name out of its whole postings too
 * (`hidesEmployers`). The notes a rule replaces are dropped, so what the user reads doesn't contradict itself.
 */
export function applyRules(
  model: Score, job: Pick<JobRow, 'title' | 'description' | 'contract' | 'facts'>, profile: Profile, anonymous: string | null, excerpt: boolean,
  postings = 0, hidesEmployers = false,
): Score {
  const score = scrubNotes(model, profile.name);
  if (talksToTheRater(`${job.title}\n${job.description ?? ''}`)) {
    // Whatever it made the model write, it doesn't rank among the good ones
    score.score = Math.min(score.score, INJECTION_CAP);
    score.trust = Math.min(score.trust, 10);
    score.trustNotes = [RULE_NOTES.injection];
  }
  // Apprenticeships are only up to 29 years of age (at any age with NASpI): a rule, not the model's guess
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const tooOld = isApprenticeship({ ...job, facts }) ? apprenticeshipProblem(profile) : null;
  if (tooOld) {
    const others = score.redFlags.filter((f) => !ABOUT_APPRENTICESHIP.test(f));
    if (tooOld === 'too-old') score.score = Math.min(score.score, TOO_OLD_CAP);
    score.redFlags = [tooOld === 'too-old' ? RULE_NOTES.tooOld : RULE_NOTES.maybeTooOld, ...others].slice(0, 3);
  }
  // A must-have that takes more than a short course, which the profile says it lacks (#265): a rule, as the age
  const missing = missingBlocking(`${job.title}\n${job.description ?? ''}`, profile.has);
  if (missing) {
    score.score = Math.min(score.score, MISSING_CAP);
    score.redFlags = [RULE_NOTES.missing(requirementInfo(missing).label), ...score.redFlags].slice(0, 3);
  }
  // Who hires? An unnamed employer behind a publisher that isn't an authorized agency
  if (anonymous) {
    const replaced = (n: string) => ABOUT_THE_PUBLISHER.test(n) || ABOUT_THE_UNNAMED.test(n);
    const others = score.trustNotes.filter((n) => n === RULE_NOTES.injection || !replaced(n));
    score.redFlags = score.redFlags.filter((f) => !ABOUT_THE_UNNAMED.test(f));
    if (harvesting(excerpt, postings, hidesEmployers)) {
      // Many postings in a few weeks, none saying for whom: collecting CVs
      score.anonymous = true;
      score.trust = Math.min(score.trust, TRUST_MIN - 5);
      score.trustNotes = [RULE_NOTES.harvest(anonymous), ...others].slice(0, 3);
    } else if (excerpt) {
      // The name (or the agency's authorization) may be in the part the job site cut: never "Affidabile", but
      // not "Sospetto" for this alone
      score.trust = Math.min(score.trust, TRUST_HIGH - 1);
      score.trustNotes = [RULE_NOTES.excerpt, ...others].slice(0, 3);
    } else {
      // Only the name is missing: «Azienda non indicata», never "Affidabile". Low only for the model's own warning
      // signs (a fee, commission only, the text talking to the rater), which then come first: they say why
      score.anonymous = true;
      score.trust = Math.min(score.trust, TRUST_HIGH - 1);
      const note = RULE_NOTES.anonymous(anonymous);
      score.trustNotes = score.trust < TRUST_MIN ? [...others.slice(0, 2), note] : [note, ...others].slice(0, 3);
    }
  }
  return score;
}

// ---- what the model must not write -----------------------------------------------------------
// The prompt forbids these, yet a small model writes them: "not on the map" and "no website" (the COMPANY CHECK
// lists only what was found), an excerpt called a red flag, "il candidato" instead of the name.

const NEGATION = /\b(?:non|nessun[oa]?|senza|manca\w*|assen(?:te|za)|priv[oa]|irreperibil\w*|introvabil\w*|not|no)\b/i;
/** Where it wasn't found ("strumenti web" alone is a skill, so a word of finding must be there too) */
const LOOKED_UP = /\b(?:mapp[ae]|maps|openstreetmap|osm|online|on line|web|internet|motor[ei] di ricerca|google|wikipedia|sit[oi])\b/i;
const FOUND = /\b(?:trov\w*|verific\w*|reperibil\w*|irreperibil\w*|introvabil\w*|present[ei]|presenz\w*|risult\w*|elencat\w*|compar\w*|tracc\w*|esist\w*|visibil\w*|identificabil\w*|indicizzat\w*|conferm\w*|censit\w*)\b/i;
const NO_SITE = /\b(?:non ha|senza|nessun|manca\w*|priv[oa] di)\b[^.]{0,25}\bsit[oi]\b/i;
const OTHER_POSTINGS = /\baltr[eio] (?:annunc[io]|pubblicazion[ei]|offert[ae]|ricerche)\b|\b(?:annunc[io]|pubblicazion[ei]) recent[ei]\b/i;

/** A note that says the employer wasn't found somewhere (no signal: the model is told never to write it) */
export function claimsNotFound(note: string): boolean {
  if (!NEGATION.test(note)) return false;
  return OTHER_POSTINGS.test(note) || NO_SITE.test(note) || (LOOKED_UP.test(note) && FOUND.test(note));
}

/**
 * A red flag that takes itself back: «I turni serali potrebbero pesare, sebbene non siano turni notturni», «inglese
 * forse insufficiente, sebbene non richiesto». Shown as a warning, it says the opposite of what it means (#216)
 */
const SELF_DENIED = /\b(?:sebbene|benché)\s[^.]{0,60}?\bnon\s+(?:l[oaie]\s+)?(?:sia|siano|è|sono|risult\p{L}*|esplicitat\p{L}*|richiest\p{L}*|indicat\p{L}*|menzionat\p{L}*|propriamente|tecnicamente)(?!\p{L})/iu;
export const takesItselfBack = (flag: string): boolean => SELF_DENIED.test(flag);

/**
 * "il candidato", "della candidata", "al/alla candidato/a"…: preposition (or article) and the word; not the
 * posting's "candidato ideale", which is not the person
 */
const CANDIDATE = /\b(il\/la|la\/il|lo\/la|il|lo|la|del|dello|della|al|allo|alla|dal|dallo|dalla|nel|nello|nella|sul|sullo|sulla|col|colla)\s+candidat[oa](?:\/[ao])?\b(?!\s+(?:ideale|perfett[oa]|richiest[oa]|cercat[oa]|giust[oa]|selezionat[oa]|prescelt[oa]))/gi;
const PREPOSITION: Record<string, string> = {
  del: 'di', dello: 'di', della: 'di', al: 'a', allo: 'a', alla: 'a', dal: 'da', dallo: 'da', dalla: 'da',
  nel: 'in', nello: 'in', nella: 'in', sul: 'su', sullo: 'su', sulla: 'su', col: 'con', colla: 'con',
};

/** «il candidato» → «Alex», «al candidato» → «ad Alex», «della candidata» → «di Alex» (capital kept) */
export function nameTheCandidate(text: string, firstName: string): string {
  if (!firstName) return text;
  return text.replace(CANDIDATE, (whole, word: string) => {
    const lower = word.toLowerCase();
    let prep = PREPOSITION[lower] ?? '';
    // "ad Alex", "ed": the euphonic d before the same vowel
    if (prep === 'a' && /^a/i.test(firstName)) prep = 'ad';
    const out = prep ? `${prep} ${firstName}` : firstName;
    return /^[A-Z]/.test(whole) ? out[0]!.toUpperCase() + out.slice(1) : out;
  });
}

/**
 * The model's notes without what it must not write: "not found on the map / online / in other postings"
 * (trust notes and red flags), an excerpt or a red flag that takes itself back; and the profile's first name instead
 * of "il candidato".
 */
export function scrubNotes(score: Score, name: string): Score {
  const firstName = name.trim().split(/\s+/)[0] ?? '';
  const fix = (list: string[]) => list.map((t) => nameTheCandidate(t, firstName));
  return {
    ...score,
    reasons: fix(score.reasons),
    redFlags: fix(score.redFlags.filter((f) => !claimsNotFound(f) && !/estratt/i.test(f) && !takesItselfBack(f))),
    trustNotes: fix(score.trustNotes.filter((n) => !claimsNotFound(n))),
  };
}
