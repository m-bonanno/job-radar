import { syncButtons } from './bot.ts';
import { expirePosting, getJob, getMatch, postingsToCheck, postingsToExpire, saveOpenCheck, setJobVia, upsertJob, type PostingToCheck } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { cliclavoroEnabled, freehireEnabled } from './settings.ts';
import { adzuna, adzunaChecksLeft, adzunaListed, type ListedAnswer } from './sources/adzuna.ts';
import { cliclavoroOfferState, UnexpectedPageError } from './sources/cliclavoro.ts';
import { freehireClosedAt, freehireDay, freehireToRaw, freehireVia, type FreehireJob } from './sources/freehire-map.ts';
import { freehireJob } from './sources/freehire.ts';
import { HttpError, SourcePausedError } from './sources/http.ts';
import { localDay } from './time.ts';

// Postings no longer open go to «Scaduti» by themselves (#128), as «Segna come scaduto» would move them:
// - freehire's are asked about once a day while in «Da vedere» or «Salvati» (GET /jobs/{slug}: only the slug is
//   sent, with the project User-Agent; it answers for closed postings too, with closed_at set). Its answer has the
//   whole description: an open posting stored with only freehire's preview (before 2 Dec 2026 its search sent no
//   more, and a posting older than a week is no longer in it) takes the whole text and is scored again, once;
// - ClicLavoro Veneto's (when switched on) the same way, from the offer's page: it keeps closed offers, with
//   «Richiesta chiusa o scaduta» (only the offer's number is in the address);
// - any posting whose last day to apply, as freehire states it (in its search or that answer), is past;
// - Adzuna's (when its keys are set) only in «Salvati», at most ADZUNA_CHECKS_PER_DAY a day (#240): a search by the
//   exact title says whether it still lists them. One no longer found says «Forse scaduto» on its card and stays
//   where it is: Adzuna never says a posting closed.
// Copies of one posting are read together (db/expiry.ts). It is not a rating, an application keeps its state, and a
// posting the user took out of «Scaduti» (put back, saved, added again by hand) is not moved there again.

/** A posting is asked about at most once in this time (once a day, with some slack for the hourly runs) */
const CHECK_EVERY_MS = 20 * 3_600_000;
/** Postings asked about per hourly run: spaced like the searches, well under freehire's 300 requests a minute */
const PER_RUN = 200;
/** ClicLavoro Veneto's offers read per hourly run: a page every 4-6 s, a few minutes at most */
const CLICLAVORO_PER_RUN = 30;

export interface ExpiryRun {
  /** Postings freehire answered about, how many it said are closed, how many it no longer shows (404) */
  asked: number;
  closed: number;
  missing: number;
  /** Postings it gave no usable answer about (asked again a day later) */
  failed: number;
  /** Open postings stored with only freehire's preview that took the whole text from its answer (scored again) */
  wholeText: number;
  /** Matches moved to «Scaduti» (one per profile) */
  moved: number;
  /** Why the questions stopped early (freehire not answering, or asking to slow down) */
  error?: string;
  /** ClicLavoro Veneto's offers, when it was asked about some: read, said closed, no usable page, why it stopped */
  cliclavoro?: { asked: number; closed: number; failed: number; error?: string };
  /**
   * Adzuna's saved postings, when it was asked about some: asked, still listed, no longer found (and which, «title»
   * (company), for the log), no answer, why it stopped
   */
  adzuna?: { asked: number; listed: number; missing: number; gone: string[]; failed: number; error?: string };
}

type OfferState = (rif: string) => Promise<'open' | 'closed'>;
type ListedState = (c: PostingToCheck) => Promise<ListedAnswer>;

let running = false;

/**
 * One run: ask freehire, ClicLavoro Veneto and Adzuna about the postings due, then move the ones no longer open. One
 * at a time. `ask` is freehire's answer for one posting, `askOffer` ClicLavoro Veneto's, `askListed` Adzuna's (tests
 * pass their own; Adzuna is asked only with its keys set, or with `askListed` given).
 */
export async function checkExpiry(
  at = Date.now(), ask: (slug: string) => Promise<FreehireJob | undefined> = freehireJob,
  askOffer: OfferState = cliclavoroOfferState, askListed?: ListedState,
): Promise<ExpiryRun> {
  const run: ExpiryRun = { asked: 0, closed: 0, missing: 0, failed: 0, wholeText: 0, moved: 0 };
  if (running) return run;
  running = true;
  try {
    const stamp = new Date(at).toISOString();
    if (freehireEnabled()) {
      for (const c of postingsToCheck('freehire', new Date(at - CHECK_EVERY_MS).toISOString(), at, PER_RUN)) {
        let job;
        try {
          job = await ask(c.sourceId);
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          // Asked to slow down: the rest waits for the next run, this one too
          if (err instanceof HttpError && err.status === 429) {
            run.error = why;
            break;
          }
          // Anything else waits a day for this posting, so one that always fails doesn't hold up the others
          saveOpenCheck(c.id, {}, stamp);
          run.failed++;
          // freehire down or out of reach: the rest waits for the next run; a refusal or an odd answer for one
          // posting: the next one
          if (!(err instanceof SyntaxError || (err instanceof HttpError && err.status < 500))) {
            run.error = why;
            break;
          }
          continue;
        }
        run.asked++;
        // No longer shown is not taken as closed: the posting may come back, and a wrong address would empty the lists
        if (!job) run.missing++;
        // A closing time still to come is not a closing yet
        const closedAt = job && freehireClosedAt(job);
        const closed = closedAt !== undefined && Date.parse(closedAt) <= at + 3_600_000 ? closedAt : undefined;
        if (closed) run.closed++;
        // Shown means still listed, unless closed (then «Scaduti» says it)
        saveOpenCheck(c.id, { closedAt: closed, applyBy: freehireDay(job?.application_deadline), listed: !job ? false : closed ? undefined : true }, stamp);
        // Where freehire took it from, for the postings found before it was kept (the card's note on aggregators)
        const via = job && freehireVia(job);
        if (via) setJobVia(c.id, via);
        // Still open: the whole text, when only the preview is stored (upsertJob: once, and only when it is longer)
        const raw = job && !closed ? freehireToRaw(job) : undefined;
        const stored = raw?.fullText && raw.sourceId === c.sourceId ? getJob(c.id) : undefined;
        if (raw && stored && stored.full_text !== 1 && upsertJob(raw).row.description !== stored.description) run.wholeText++;
      }
    }
    if (cliclavoroEnabled()) {
      const due = postingsToCheck('cliclavoro', new Date(at - CHECK_EVERY_MS).toISOString(), at, CLICLAVORO_PER_RUN);
      if (due.length) run.cliclavoro = await checkOffers(due, askOffer, stamp);
    }
    const listedAsk = askListed ?? (adzuna.enabled() ? adzunaListed : undefined);
    const left = listedAsk ? adzunaChecksLeft() : 0;
    if (listedAsk && left > 0) {
      const due = postingsToCheck('adzuna', new Date(at - CHECK_EVERY_MS).toISOString(), at, left, true);
      if (due.length) run.adzuna = await checkListed(due, listedAsk, stamp);
    }
    for (const jobId of postingsToExpire(localDay(new Date(at)))) {
      for (const profileId of expirePosting(jobId)) {
        run.moved++;
        broadcast('match', getMatch(jobId, profileId));
        // One edit at a time, not a burst Telegram would refuse
        await syncButtons(jobId, profileId);
      }
    }
  } finally {
    running = false;
  }
  const az = run.adzuna;
  if (az) {
    log(`[expiry] Adzuna asked about ${az.asked} saved postings (${az.listed} still listed, ${az.missing} no longer found`
      + `${az.failed ? `, ${az.failed} not answered` : ''})${az.gone.length ? `; no longer found: ${az.gone.join(', ')}` : ''}`
      + `${az.error ? `; stopped: ${az.error}` : ''}`);
  }
  const cc = run.cliclavoro;
  if (cc) {
    log(`[expiry] ClicLavoro Veneto: ${cc.asked} offers read (${cc.closed} closed${cc.failed ? `, ${cc.failed} without a usable page` : ''})`
      + `${cc.error ? `; stopped: ${cc.error}` : ''}`);
  }
  if (run.asked || run.failed || run.moved || run.error) {
    log(`[expiry] freehire asked about ${run.asked} postings (${run.closed} closed, ${run.missing} no longer shown`
      + `${run.failed ? `, ${run.failed} not answered` : ''}${run.wholeText ? `, ${run.wholeText} took the whole text` : ''}), ${run.moved} moved to «Scaduti»${run.error ? `; stopped: ${run.error}` : ''}`);
  }
  return run;
}

/**
 * ClicLavoro Veneto's offers due, one page each: «Richiesta chiusa o scaduta» closes the posting, from now. A page in
 * another shape, or a refusal for one offer, concludes nothing (asked again a day later); the site pausing us, down
 * or out of reach stops the rest until the next run.
 */
async function checkOffers(due: { id: string; sourceId: string }[], askOffer: OfferState, stamp: string) {
  const run: NonNullable<ExpiryRun['cliclavoro']> = { asked: 0, closed: 0, failed: 0 };
  for (const c of due) {
    let state;
    try {
      state = await askOffer(c.sourceId);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      if (err instanceof SourcePausedError) {
        run.error = why;
        break;
      }
      saveOpenCheck(c.id, {}, stamp);
      run.failed++;
      if (!(err instanceof UnexpectedPageError || (err instanceof HttpError && err.status < 500))) {
        run.error = why;
        break;
      }
      continue;
    }
    run.asked++;
    if (state === 'closed') run.closed++;
    saveOpenCheck(c.id, state === 'closed' ? { closedAt: stamp } : { listed: true }, stamp);
  }
  return run;
}

/**
 * Adzuna's saved postings due, one search each (#240): still listed or no longer found is kept on the posting, an
 * answer that concludes nothing changes neither. A refusal for one waits a day; the budget spent, Adzuna asking to
 * slow down, down or out of reach stops the rest until the next run.
 */
async function checkListed(due: PostingToCheck[], askListed: ListedState, stamp: string) {
  const run: NonNullable<ExpiryRun['adzuna']> = { asked: 0, listed: 0, missing: 0, gone: [], failed: 0 };
  for (const c of due) {
    let answer;
    try {
      answer = await askListed(c);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      if (err instanceof SourcePausedError || (err instanceof HttpError && err.status === 429)) {
        run.error = why;
        break;
      }
      saveOpenCheck(c.id, {}, stamp);
      run.failed++;
      if (!(err instanceof SyntaxError || (err instanceof HttpError && err.status < 500))) {
        run.error = why;
        break;
      }
      continue;
    }
    run.asked++;
    if (answer === 'listed') run.listed++;
    if (answer === 'missing') {
      run.missing++;
      // Which one, so the log says it (the title and company as Adzuna gave them: nothing of the profile's)
      run.gone.push(`«${c.title}»${c.company ? ` (${c.company})` : ''}`);
    }
    saveOpenCheck(c.id, { listed: answer === 'unknown' ? undefined : answer === 'listed' }, stamp);
  }
  return run;
}

/** Hourly, the first run a few minutes after the start (after the first searches) */
export function startExpiryChecks(): void {
  const tick = () => void checkExpiry().catch((err) => log('[expiry]', err instanceof Error ? err.message : err));
  setTimeout(tick, 5 * 60_000);
  setInterval(tick, 3_600_000);
}
