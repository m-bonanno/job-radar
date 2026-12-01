import type { Match } from '../../../shared/types.ts';
import {
  clearNotifyError, createMatch, failedAlerts, getMatch, getSetting, markNotified, markNotifyFailed, nextPendingMatch, pendingCount,
  recordSourceRun, saveError, sourceStatuses, deferMatch, saveScorerFilter, saveScore, setJobDescription, upsertJob,
} from './db.ts';
import { TRUST_MIN } from '../../../shared/rules.ts';
import { checkCompany, describeCheck } from './company.ts';
import { broadcast } from './events.ts';
import { filterJob } from './filters.ts';
import { getProfile, listProfiles } from './profiles.ts';
import { llmHealthy, scoreJob } from './scorer.ts';
import { adzuna } from './sources/adzuna.ts';
import { jooble } from './sources/jooble.ts';
import { linkedin } from './sources/linkedin.ts';
import { jobMessage, sendTelegram, telegramConfigured } from './telegram.ts';
import type { Profile, Source, SourceId } from './types.ts';

export const sources: Source[] = [adzuna, jooble, linkedin];

const running = new Set<SourceId>();
export const isRunning = (id: SourceId) => running.has(id);

const log = (...args: unknown[]) => console.log(new Date().toISOString(), ...args);

// ---- polling ---------------------------------------------------------------

export async function pollSource(source: Source): Promise<void> {
  if (!source.enabled() || running.has(source.id)) return;
  running.add(source.id);
  broadcast('status', {});
  let found = 0;
  let fresh = 0;
  const errors: string[] = [];

  try {
    outer: for (const profile of listProfiles()) {
      const tracks = [...profile.tracks].sort((a, b) => a.priority - b.priority);
      const queries = source.combineQueries
        ? tracks.map((t) => t.queries.map((q) => (q.includes(' ') ? `"${q}"` : q)).join(' OR '))
        : tracks.flatMap((t) => t.queries);
      for (const query of queries) {
        try {
          const jobs = await source.search(query, profile);
          found += jobs.length;
          for (const raw of jobs) {
            const { row, isNew } = upsertJob(raw);
            if (isNew) fresh++;
            if (row.duplicate_of) continue;
            createMatch(row.id, profile.id, query, filterJob(row, profile));
          }
          if (jobs.length) broadcast('jobs', { source: source.id });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          errors.push(`${query}: ${message}`);
          // Rate limited: stop this run instead of hammering the site
          if (/429|rate limited/.test(message)) break outer;
        }
      }
    }
  } finally {
    running.delete(source.id);
    recordSourceRun(source.id, found, fresh, errors.length ? errors.slice(0, 3).join(' | ') : undefined);
    log(`[${source.id}] found ${found}, new ${fresh}${errors.length ? `, ${errors.length} errors` : ''}`);
    broadcast('status', {});
    wakeScorer();
  }
}

export function startPolling(): void {
  sources.forEach((source, i) => {
    const loop = async () => {
      await pollSource(source).catch((err) => log(`[${source.id}]`, err));
      setTimeout(loop, source.pollMinutes() * 60_000);
    };
    // Resume the schedule from the last run (restarts don't trigger an extra poll),
    // and stagger the sources so they don't all start at once
    const last = sourceStatuses().find((r) => r.source === source.id)?.last_run_at;
    const due = last ? Date.parse(last) + source.pollMinutes() * 60_000 - Date.now() : 0;
    setTimeout(loop, Math.max(due, 0) + 2000 + i * 15_000);
  });
}

// ---- scoring ---------------------------------------------------------------

let wake: (() => void) | undefined;
export function wakeScorer(): void {
  wake?.();
}
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    wake = () => {
      clearTimeout(t);
      resolve();
    };
  });

export let scorerState: 'idle' | 'scoring' | 'llm-down' = 'idle';

export async function runScorer(): Promise<never> {
  for (;;) {
    await sweepAlerts().catch((err) => log('[telegram]', err));
    const next = nextPendingMatch();
    if (!next) {
      scorerState = 'idle';
      await sleep(60_000);
      continue;
    }
    if (!(await llmHealthy())) {
      if (scorerState !== 'llm-down') broadcast('status', {});
      scorerState = 'llm-down';
      await sleep(30_000);
      continue;
    }
    scorerState = 'scoring';
    const { job, profileId } = next;
    try {
      const profile = getProfile(profileId);
      if (!profile) throw new Error(`profilo ${profileId} non trovato`);

      const source = sources.find((s) => s.id === job.source);
      if (source?.details && (job.description ?? '').length < 300) {
        try {
          const full = await source.details(job.source_id);
          if (full) {
            job.description = full;
            setJobDescription(job.id, full);
          }
        } catch (err) {
          // Rate limited: try this job again later instead of judging it on the title alone
          if (/429|rate limited/.test(String(err))) {
            deferMatch(next, 30 * 60_000);
            continue;
          }
        }
      }
      // The full description can contain excluded keywords the snippet didn't show
      const reason = filterJob(job, profile);
      if (reason) {
        saveScorerFilter(next, reason);
      } else {
        const check = await checkCompany(job, profile.location.searchWhere);
        const score = await scoreJob(job, profile, describeCheck(check));
        // Dropped when the profile was saved or a rescore started while scoring
        if (saveScore(next, score)) await maybeNotify(job.id, profile);
        else log(`[scorer] ${job.id}: profile changed while scoring, result dropped`);
      }
    } catch (err) {
      saveError(next, err instanceof Error ? err.message : String(err));
    }
    broadcast('match', getMatch(job.id, profileId));
    broadcast('status', { pending: pendingCount() });
  }
}

// ---- notifications ---------------------------------------------------------

export const notifyKey = (profileId: string) => `notifyEnabledAt:${profileId}`;

// At most ALERTS_PER_HOUR automatic alerts per hour; the ones over the cap are not sent one
// by one but counted in a single "N more" message per hour (the channel shouldn't flood).
const ALERTS_PER_HOUR = 10;
const HOUR = 3_600_000;
const sentAt: number[] = [];
const overflow = new Map<string, number>(); // profile id -> jobs over the cap not yet summarized
let lastSummaryAt = 0;

/** Would this match be sent automatically now? */
function alertWanted(match: Match | undefined, profile: Profile): match is Match {
  if (!profile.notify.telegram || !telegramConfigured()) return false;
  const enabledAt = getSetting(notifyKey(profile.id));
  if (!enabledAt || !match || match.status !== 'scored' || match.score === null) return false;
  // Only jobs discovered after alerts were switched on: no flood of old postings
  if (match.firstSeenAt < enabledAt || match.notifiedAt || match.userState === 'hidden') return false;
  if (match.score < profile.notify.minScore) return false;
  if (match.trust !== null && match.trust < TRUST_MIN) return false; // looks like fluff or a scam
  if (match.postedAt && Date.now() - Date.parse(match.postedAt) > 4 * 86_400_000) return false;
  return true;
}

async function maybeNotify(jobId: string, profile: Profile): Promise<void> {
  const match = getMatch(jobId, profile.id);
  if (!alertWanted(match, profile)) {
    if (match) clearNotifyError(jobId, profile.id); // no longer wanted (hidden, too old…): stop retrying
    return;
  }
  while (sentAt.length && Date.now() - sentAt[0]! > HOUR) sentAt.shift();
  if (sentAt.length >= ALERTS_PER_HOUR) {
    overflow.set(profile.id, (overflow.get(profile.id) ?? 0) + 1);
    clearNotifyError(jobId, profile.id);
    return;
  }
  try {
    markNotified(jobId, profile.id, await sendTelegram(jobMessage(match, profile)));
    sentAt.push(Date.now());
    broadcast('match', getMatch(jobId, profile.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    markNotifyFailed(jobId, profile.id, message);
    log('[telegram]', message, '(will retry)');
  }
}

let lastAlertSweep = 0;

/** Retry failed alerts and send the hourly "N more" summary. Runs from the scorer loop. */
async function sweepAlerts(): Promise<void> {
  if (Date.now() - lastAlertSweep < 5 * 60_000) return;
  lastAlertSweep = Date.now();
  for (const profile of listProfiles()) {
    for (const jobId of failedAlerts(profile.id)) await maybeNotify(jobId, profile);
  }
  if (Date.now() - lastSummaryAt < HOUR) return;
  for (const [profileId, n] of overflow) {
    const profile = getProfile(profileId);
    if (!n || !profile?.notify.telegram || !telegramConfigured()) {
      overflow.delete(profileId);
      continue;
    }
    try {
      await sendTelegram(`📬 Altri ${n} annunci adatti: aprili in Job Radar`);
      overflow.delete(profileId);
      lastSummaryAt = Date.now();
    } catch (err) {
      log('[telegram]', err instanceof Error ? err.message : err, '(summary, will retry)');
    }
  }
}
