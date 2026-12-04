import { syncButtons } from './bot.ts';
import { expirePosting, freehireToCheck, getMatch, postingsToExpire, saveFreehireCheck } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { freehireEnabled } from './settings.ts';
import { freehireClosedAt, freehireDay, type FreehireJob } from './sources/freehire-map.ts';
import { freehireJob } from './sources/freehire.ts';
import { HttpError } from './sources/http.ts';
import { localDay } from './time.ts';

// Postings no longer open go to «Scaduti» by themselves (#128), as «Segna come scaduto» would move them:
// - freehire's are asked about once a day while in «Da vedere» or «Salvati» (GET /jobs/{slug}: only the slug is
//   sent, with the project User-Agent; it answers for closed postings too, with closed_at set);
// - any posting whose last day to apply, as freehire states it (in its search or that answer), is past.
// Copies of one posting are read together (db/expiry.ts). It is not a rating, an application keeps its state, and a
// posting the user took out of «Scaduti» (put back, saved, added again by hand) is not moved there again.

/** A posting is asked about at most once in this time (once a day, with some slack for the hourly runs) */
const CHECK_EVERY_MS = 20 * 3_600_000;
/** Postings asked about per hourly run: spaced like the searches, well under freehire's 300 requests a minute */
const PER_RUN = 200;

export interface ExpiryRun {
  /** Postings freehire answered about, how many it said are closed, how many it no longer shows (404) */
  asked: number;
  closed: number;
  missing: number;
  /** Postings it gave no usable answer about (asked again a day later) */
  failed: number;
  /** Matches moved to «Scaduti» (one per profile) */
  moved: number;
  /** Why the questions stopped early (freehire not answering, or asking to slow down) */
  error?: string;
}

let running = false;

/**
 * One run: ask freehire about the postings due, then move the ones no longer open. One at a time. `ask` is freehire's
 * answer for one posting (tests pass their own).
 */
export async function checkExpiry(
  at = Date.now(), ask: (slug: string) => Promise<FreehireJob | undefined> = freehireJob,
): Promise<ExpiryRun> {
  const run: ExpiryRun = { asked: 0, closed: 0, missing: 0, failed: 0, moved: 0 };
  if (running) return run;
  running = true;
  try {
    const stamp = new Date(at).toISOString();
    if (freehireEnabled()) {
      for (const c of freehireToCheck(new Date(at - CHECK_EVERY_MS).toISOString(), at, PER_RUN)) {
        let job;
        try {
          job = await ask(c.slug);
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          // Asked to slow down: the rest waits for the next run, this one too
          if (err instanceof HttpError && err.status === 429) {
            run.error = why;
            break;
          }
          // Anything else waits a day for this posting, so one that always fails doesn't hold up the others
          saveFreehireCheck(c.id, {}, stamp);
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
        saveFreehireCheck(c.id, { closedAt: closed, applyBy: freehireDay(job?.application_deadline) }, stamp);
      }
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
  if (run.asked || run.failed || run.moved || run.error) {
    log(`[expiry] freehire asked about ${run.asked} postings (${run.closed} closed, ${run.missing} no longer shown`
      + `${run.failed ? `, ${run.failed} not answered` : ''}), ${run.moved} moved to «Scaduti»${run.error ? `; stopped: ${run.error}` : ''}`);
  }
  return run;
}

/** Hourly, the first run a few minutes after the start (after the first searches) */
export function startExpiryChecks(): void {
  const tick = () => void checkExpiry().catch((err) => log('[expiry]', err instanceof Error ? err.message : err));
  setTimeout(tick, 5 * 60_000);
  setInterval(tick, 3_600_000);
}
