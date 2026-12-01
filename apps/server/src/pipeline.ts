import type { Match } from '../../../shared/types.ts';
import {
  clearNotifyError, createMatch, deferAttempt, deferMatch, failedAlerts, getJob, getMatch, getSetting,
  markNotified, markNotifyFailed, nextJobWithoutFacts, nextPendingMatch, saveFacts, pendingCount, pruneOld, recordDetailsAttempt,
  recordSourceRun, saveError, saveScore, saveScorerFilter, setDistance, setJobDescription, sourceStatuses, upsertJob,
} from './db.ts';
import { describeDistance, jobDistance } from './geo.ts';
import { TRUST_MIN, wantsRemote } from '../../../shared/rules.ts';
import { checkCompany, describeCheck } from './company.ts';
import { broadcast } from './events.ts';
import { extractFacts } from './facts.ts';
import { filterJob } from './filters.ts';
import { getProfile, listProfiles } from './profiles.ts';
import { LlmTransientError, llmHealthy, scoreJob } from './scorer.ts';
import { jooble } from './sources/jooble.ts';
import { linkedin } from './sources/linkedin.ts';
import { freehire } from './sources/freehire.ts';
import { jobMessage, sendTelegram, telegramConfigured } from './telegram.ts';
import { SourcePausedError } from './sources/http.ts';
import type { JobRow } from './db.ts';
import type { PollSkip, Profile, Source, SourceId } from './types.ts';
import { log } from './log.ts';

export const sources: Source[] = [jooble, freehire, linkedin];

const running = new Set<SourceId>();
export const isRunning = (id: SourceId) => running.has(id);


// ---- polling ---------------------------------------------------------------

export async function pollSource(source: Source): Promise<void> {
  if (!source.enabled() || running.has(source.id)) return;
  running.add(source.id);
  broadcast('status', {});
  let found = 0;
  let fresh = 0;
  const seen = new Map<string, Awaited<ReturnType<Source['search']>>>();
  const errors: string[] = [];

  try {
    outer: for (const profile of listProfiles()) {
      const tracks = [...profile.tracks].sort((a, b) => a.priority - b.priority);
      const queries = source.combineQueries
        ? tracks.map((t) => t.queries.map((q) => (q.includes(' ') ? `"${q}"` : q)).join(' OR '))
        : tracks.flatMap((t) => t.queries);
      // Local searches, unless the profile wants remote work only; plus remote ones in its remote area
      const searches = [
        ...(profile.travel?.remoteOnly ? [] : queries.map((query) => ({ query, remote: false }))),
        ...(wantsRemote(profile) && source.searchRemote ? queries.map((query) => ({ query, remote: true })) : []),
      ];
      for (const { query, remote } of searches) {
        try {
          // The same search for two profiles (same words, place and radius) is sent once per run
          const key = JSON.stringify(remote
            ? [query.toLowerCase().trim(), 'remote', profile.location.remoteArea ?? 'it']
            : [query.toLowerCase().trim(), profile.location.searchWhere.toLowerCase(), profile.location.radiusKm]);
          let jobs = seen.get(key);
          if (!jobs) {
            jobs = remote ? await source.searchRemote!(query, profile) : await source.search(query, profile);
            seen.set(key, jobs);
            found += jobs.length;
          }
          for (const raw of jobs) {
            const { row, isNew } = upsertJob(raw);
            if (isNew) fresh++;
            // A duplicate counts for its twin: the twin may not have a match for this profile yet
            const job = row.duplicate_of ? getJob(row.duplicate_of) : row;
            if (job) createMatch(job.id, profile.id, query, filterJob(job, profile));
          }
          if (jobs.length) broadcast('jobs', { source: source.id });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // A pause isn't about one query: show only the explanation
          errors.push(err instanceof SourcePausedError ? err.ui : `${query}: ${message}`);
          // Rate limited or paused: stop this run instead of hammering the site
          if (err instanceof SourcePausedError || /429|rate limited/.test(message)) break outer;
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

/**
 * A search asked for by the user (button or profile save) on an enabled source. Sources with a minimum gap
 * (LinkedIn) are skipped when they ran recently or are paused; the reason is returned.
 */
export function triggerPoll(source: Source): PollSkip | undefined {
  if (running.has(source.id)) return { id: source.id, reason: 'ricerca già in corso' };
  const paused = source.pausedUntil?.() ?? 0;
  if (paused) {
    const at = new Date(paused).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    return { id: source.id, reason: `in pausa fino alle ${at}` };
  }
  if (source.minManualGapMinutes) {
    const last = sourceStatuses().find((r) => r.source === source.id)?.last_run_at;
    const ago = last ? (Date.now() - Date.parse(last)) / 60_000 : Infinity;
    if (ago < source.minManualGapMinutes) {
      return { id: source.id, reason: `ultima ricerca ${Math.floor(ago)} min fa, riprova tra ${Math.ceil(source.minManualGapMinutes - ago)} min` };
    }
  }
  void pollSource(source);
  return undefined;
}

/** Daily clean-up of old jobs and lookups */
export function startPruning(): void {
  const prune = () => {
    try {
      const { jobs, companies, places } = pruneOld();
      if (jobs || companies || places) {
        log(`[prune] removed ${jobs} old jobs, ${companies} old company lookups, ${places} old place lookups`);
      }
    } catch (err) {
      log('[prune]', err);
    }
  };
  setTimeout(prune, 60_000);
  setInterval(prune, 86_400_000);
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

const DETAILS_MAX_FAILURES = 2;
const LLM_MAX_ATTEMPTS = 3;

// Jobs deferred by one pause are spread out after it ends (not all retried at once)
let spreadBase = 0;
let spreadCount = 0;
function spreadAfter(until: number): number {
  if (until !== spreadBase) {
    spreadBase = until;
    spreadCount = 0;
  }
  return Math.max(until - Date.now(), 0) + spreadCount++ * (30_000 + Math.random() * 60_000);
}

export let scorerState: 'idle' | 'scoring' | 'llm-down' = 'idle';

export async function runScorer(): Promise<never> {
  for (;;) {
    await sweepAlerts().catch((err) => log('[telegram]', err));
    const next = nextPendingMatch();
    if (!next) {
      scorerState = 'idle';
      // Nothing to score: read the details of older jobs that don't have them yet
      if (await backfillFacts()) continue;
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
      const detailsWanted = (job.description ?? '').length < 300
        && (job.details_tried_at === null || (job.details_failures > 0 && job.details_failures < DETAILS_MAX_FAILURES));
      if (source?.details && detailsWanted) {
        try {
          const full = await source.details(job.source_id);
          recordDetailsAttempt(job.id, true);
          if (full) {
            job.description = full;
            setJobDescription(job.id, full);
          }
        } catch (err) {
          // Paused or rate limited: try this job again later instead of judging it on the title alone
          if (err instanceof SourcePausedError) {
            deferMatch(next, spreadAfter(err.until));
            continue;
          }
          // Other failures: one more try later, then judge it on the title
          if (recordDetailsAttempt(job.id, false) < DETAILS_MAX_FAILURES) {
            log(`[${job.source}] details for ${job.id} failed: ${err instanceof Error ? err.message : err}`);
            deferMatch(next, 30 * 60_000);
            continue;
          }
        }
      }
      // The full description can contain excluded keywords the snippet didn't show (not for a job the
      // user added by hand: they chose it)
      const reason = job.source === 'manual' ? null : filterJob(job, profile);
      if (reason) {
        saveScorerFilter(next, reason);
      } else {
        const check = await checkCompany(job, profile.location.searchWhere);
        const distance = await jobDistance(job, profile, check?.osm?.found ? check.osm.coords ?? null : null);
        setDistance(job.id, profile.id, distance?.km ?? null, distance?.precise ?? false);
        if (job.facts_at === null) await readFacts(job);
        const score = await scoreJob(job, profile, describeCheck(check), describeDistance(distance));
        // Dropped when the profile was saved or a rescore started while scoring
        if (saveScore(next, score)) await maybeNotify(job.id, profile);
        else log(`[scorer] ${job.id}: profile changed while scoring, result dropped`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // LLM restarting, reloading the model or answering badly: try again in 5 minutes,
      // and only give up after LLM_MAX_ATTEMPTS
      const attempts = err instanceof LlmTransientError ? deferAttempt(next, 5 * 60_000) : undefined;
      if (attempts !== undefined && attempts < LLM_MAX_ATTEMPTS) log(`[scorer] ${job.id}: ${message} (attempt ${attempts}, retrying in 5 min)`);
      else saveError(next, message);
    }
    broadcast('match', getMatch(job.id, profileId));
    broadcast('status', { pending: pendingCount() });
  }
}

/** Read and store a job's details (pay, CCNL…). A failure doesn't stop the scoring: LLM hiccups are tried again later. */
async function readFacts(job: JobRow): Promise<void> {
  try {
    saveFacts(job.id, await extractFacts(job));
  } catch (err) {
    log(`[facts] ${job.id}: ${err instanceof Error ? err.message : err}`);
    if (!(err instanceof LlmTransientError)) saveFacts(job.id, null);
  }
}

/** One job without details, while idle; true when one was done */
async function backfillFacts(): Promise<boolean> {
  const job = nextJobWithoutFacts();
  if (!job || !(await llmHealthy())) return false;
  const before = job.facts_at;
  await readFacts(job);
  for (const profile of listProfiles()) {
    const match = getMatch(job.id, profile.id);
    if (match) broadcast('match', match);
  }
  // A transient failure leaves the job as it was: don't spin on it
  return getJob(job.id)?.facts_at !== before;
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
