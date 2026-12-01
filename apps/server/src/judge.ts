import { apprenticeshipProblem, isApprenticeship, TRUST_MIN } from '../../../shared/rules.ts';
import type { JobFacts } from '../../../shared/types.ts';
import { anonymousPublisher, contactLine, describeCheck, type CompanyCheck } from './company.ts';
import type { JobRow } from './db.ts';
import { talksToTheRater } from './rater.ts';
import { isExcerpt, scoreJob } from './scorer.ts';
import type { Profile, Score } from './types.ts';

/**
 * The whole judgement of one posting for one profile: the evidence (company check, contact, distance)
 * goes to the LLM, then the rules the LLM must not overrule are applied. Used by the scorer and by the
 * eval (`npm run eval`), so both measure the same thing. `cv` replaces the profile's CV files (eval).
 */
export async function judgeJob(job: JobRow, profile: Profile, check: CompanyCheck | null, distance: string, cv?: string): Promise<Score> {
  const evidence = `${describeCheck(check)}\n${contactLine(job, check?.name ?? null, isExcerpt(job))}`;
  const score = await scoreJob(job, profile, evidence, distance, cv);
  if (talksToTheRater(`${job.title}\n${job.description ?? ''}`)) {
    // Whatever it made the model write, it doesn't rank among the good ones
    score.score = Math.min(score.score, 40);
    score.trust = Math.min(score.trust, 10);
    score.trustNotes = ['L\'annuncio contiene frasi rivolte a un sistema di valutazione automatico: è un tentativo di manipolazione.', ...score.trustNotes].slice(0, 3);
  }
  // Who hires? An unnamed employer behind a publisher that isn't an authorized agency is never
  // "Da verificare": it is how CV harvesting looks, and it is not sent to Telegram
  // Apprenticeships are only up to 29 years of age (at any age with NASpI): a rule, not the model's guess
  const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
  const tooOld = isApprenticeship({ ...job, facts }) ? apprenticeshipProblem(profile) : null;
  if (tooOld === 'too-old') {
    score.score = Math.min(score.score, 20);
    score.redFlags = ['Contratto di apprendistato: si può fare solo fino a 29 anni (a ogni età solo con la NASpI).', ...score.redFlags].slice(0, 3);
  } else if (tooOld === 'maybe') {
    score.redFlags = ['Contratto di apprendistato: possibile solo prima di compiere 30 anni (o con la NASpI).', ...score.redFlags].slice(0, 3);
  }
  const anonymous = anonymousPublisher(check, job.description);
  if (anonymous && score.trust >= TRUST_MIN) {
    score.trust = TRUST_MIN - 5;
    score.trustNotes = [
      `${anonymous} non dice per quale azienda cerca e non risulta un'agenzia per il lavoro autorizzata: chiedi il nome dell'azienda prima di mandare il CV.`,
      ...score.trustNotes,
    ].slice(0, 3);
  }
  return score;
}
