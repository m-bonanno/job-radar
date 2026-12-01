import { TRUST_MIN } from '../../../shared/rules.ts';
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
    score.trust = Math.min(score.trust, 10);
    score.trustNotes = ['L\'annuncio contiene frasi rivolte a un sistema di valutazione automatico: è un tentativo di manipolazione.', ...score.trustNotes].slice(0, 3);
  }
  // Who hires? An unnamed employer behind a publisher that isn't an authorized agency is never
  // "Da verificare": it is how CV harvesting looks, and it is not sent to Telegram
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
