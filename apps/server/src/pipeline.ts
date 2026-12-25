import {
  CHOSEN_BY_USER, clearDeferredAlerts, clearNotifyError, companyPostings, createMatch, dailyBackup, deferredAlerts, publishesForOthers, deferAttempt, missingRuleMatches,
  hidesEmployers, unnamedRuleMatches,
  checkRoom, deferMatch, diskFull, failedAlerts, getJob, getMatch, getSetting, markNotifyDeferred, markNotifyFailed, nextJobWithoutFacts, nextPendingMatch, saveFacts,
  pendingCount, profilesWithDeferredAlerts, pruneOld, recordDetailsAttempt, matchesForRefilter, queueSnapshot, recordSourceRun, requeueMatch,
  firstCopy, onAnotherCard, saveFilter, requeueErrors, saveError, saveScore, saveScorerFilter, setDistance, setJobDescription, setSetting, sourceStatuses, upsertJob,
} from './db.ts';
import { addSample, parseSamples, queueView, reconcile, SOON_MS, type Round } from './progress.ts';
import { companyRefreshProgress } from './companyRefresh.ts';
import { transitImportProgress } from './transit/feedImport.ts';
import type { Activity, JobFacts } from '../../../shared/types.ts';
import { localDay, localTime } from './time.ts';
import { describeDistance } from './geo.ts';
import { clip, MAX_TEXT } from './text.ts';
import { distancesFor, storedDistance } from './workplace.ts';
import { missingBlocking } from '../../../shared/requirements.ts';
import { COMPANY_WINDOW_DAYS, employerOf, HARVEST_POSTINGS, mayHideEmployer, SCORE_OK, TRUST_MIN, wantsRemote } from '../../../shared/rules.ts';
import { checkCompany, completeCompany, type CompanyCheck } from './company.ts';
import { harvesting, judgeJob } from './judge.ts';
import { broadcast } from './events.ts';
import { extractFacts, FACTS_VERSION } from './facts.ts';
import { filterJob } from './filters.ts';
import { notePosting } from './notifications.ts';
import { getProfile, KEEP_DELETED_DAYS, listProfiles, purgeDeletedProfiles } from './profiles.ts';
import { backupProfiles } from './backups.ts';
import { tasteFor } from './taste.ts';
import { CLAUDE_REFUSED, CLOUD_REFUSED, CloudBusyError, CloudChangedError, CloudKeyError } from './aiErrors.ts';
import { isExcerpt, LlmTransientError, llmHealthy, llmIdle, onCloud, PROMPT_VERSION, withoutAi, withProfileLlm } from './scorer.ts';
import { cloudReady, cloudRoute, usesCloud } from './cloudAi.ts';
import { aiSetup, currentModel } from './models.ts';
import { jooble } from './sources/jooble.ts';
import { linkedin } from './sources/linkedin.ts';
import { freehire } from './sources/freehire.ts';
import { cliclavoro } from './sources/cliclavoro.ts';
import { adzuna } from './sources/adzuna.ts';
import { chatOf, sendTelegram, telegramReady } from './telegram.ts';
import { alertWanted, sendJobAlert } from './bot.ts';
import { SourcePausedError } from './sources/http.ts';
import { noteSpeed } from './speed.ts';
import { trialDue, tryModel } from './trial.ts';
import type { JobRow, PendingMatch } from './db.ts';
import type { PollSkip, Profile, Score, Source, SourceId } from './types.ts';
import { log } from './log.ts';

export const sources: Source[] = [jooble, freehire, adzuna, cliclavoro, linkedin];

const running = new Set<SourceId>();
export const isRunning = (id: SourceId) => running.has(id);


// ---- polling ---------------------------------------------------------------

export async function pollSource(source: Source): Promise<void> {
  if (!source.enabled() || running.has(source.id)) return;
  // Nobody to search for (a new install before its first profile): not a run, so the first profile's search isn't
  // put off by a whole interval (pollForNewProfile starts it at once)
  if (listProfiles().length === 0) return;
  running.add(source.id);
  broadcast('status', {});
  pushActivity();
  let found = 0;
  let fresh = 0;
  // Searches that answered: one is enough for the run to count as working (the others' errors are kept apart)
  let okSearches = 0;
  const seen = new Map<string, Awaited<ReturnType<Source['search']>>>();
  const errors: string[] = [];
  // Profiles that got new matches: each reloads its list once, after its searches (not after every one of them)
  const grown = new Set<string>();
  const tellGrown = (profileId: string) => {
    if (grown.delete(profileId)) broadcast('jobs', { profileId });
  };
  // The new postings of the profiles with no AI at all (#225), which nothing scores: their distance is worked out
  // after the run, in the background
  const unscored = new Map<string, string[]>();
  // The searches sent before a limit stopped the last run (Adzuna's daily one): this run sends the others, which else
  // would never go
  const sentKey = `poll:sent:${source.id}`;
  const sent = new Set(JSON.parse(getSetting(sentKey) ?? '[]') as string[]);
  let stopped = false;

  try {
    const noAi = new Set(withoutAi(listProfiles().map((p) => p.id), await aiSetup()));
    for (const profile of listProfiles()) {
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
            : [query.toLowerCase().trim(), profile.location.searchWhere.toLowerCase(), profile.location.radiusKm, source.places?.(profile)]);
          if (sent.has(key)) continue;
          let jobs = seen.get(key);
          // After a limit no more is sent, but who shares a search already answered still gets its postings
          if (!jobs && stopped) continue;
          if (!jobs) {
            jobs = remote ? await source.searchRemote!(query, profile) : await source.search(query, profile);
            seen.set(key, jobs);
            found += jobs.length;
            okSearches++;
            if (!getProfile(profile.id)) break; // deleted while the site answered: nothing of it is written again
          }
          let created = 0;
          for (const raw of jobs) {
            const { row, isNew } = upsertJob(raw);
            if (isNew) fresh++;
            // A duplicate counts for its twin: the twin may not have a match for this profile yet. Not for one someone
            // else added by hand, whose text (and the link it may lack) is theirs: the first copy a site gave, then
            const twin = row.duplicate_of ? getJob(row.duplicate_of) : row;
            const job = twin?.source === 'manual' && !getMatch(twin.id, profile.id) ? firstCopy(twin.id) : twin;
            if (!job || onAnotherCard(job, profile.id, true)) continue;
            const filter = filterJob(job, profile);
            if (!createMatch(job.id, profile.id, query, filter)) continue;
            created++;
            if (!filter && noAi.has(profile.id)) unscored.set(profile.id, [...(unscored.get(profile.id) ?? []), job.id]);
          }
          if (created) grown.add(profile.id);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // A pause isn't about one query: show only the explanation
          errors.push(err instanceof SourcePausedError ? err.ui : `${query}: ${message}`);
          // Rate limited or paused: this run asks for nothing more instead of hammering the site
          if (err instanceof SourcePausedError || /429|rate limited/.test(message)) stopped = true;
        }
      }
      tellGrown(profile.id);
    }
    setSetting(sentKey, JSON.stringify(stopped ? [...sent, ...seen.keys()] : []));
  } finally {
    for (const profileId of [...grown]) tellGrown(profileId);
    running.delete(source.id);
    // Worked when a search answered, or when nothing failed (a run without searches)
    const ok = okSearches > 0 || errors.length === 0;
    recordSourceRun(source.id, { found, fresh, ok, error: errors.length ? errors.slice(0, 3).join(' | ') : undefined });
    log(`[${source.id}] found ${found}, new ${fresh}${errors.length ? `, ${errors.length} errors (${okSearches} searches answered)` : ''}`);
    broadcast('status', {});
    wakeScorer();
    for (const [profileId, jobIds] of unscored) void distancesFor(profileId, jobIds);
  }
}

/**
 * The rule filters again on every job of a profile (after its settings or the rules changed): newly rejected
 * jobs move to "filtered", jobs that now pass go back to the AI. Jobs added by hand, saved or applied to are
 * left alone. Returns how many went back to the AI.
 */
export function refilterMatches(profile: Profile): number {
  let requeued = 0;
  for (const job of matchesForRefilter(profile.id)) {
    if (job.source === 'manual' || job.query === CHOSEN_BY_USER) continue;
    if (job.user_state === 'saved' || job.user_state === 'applied') continue;
    const reason = filterJob(job, profile);
    if (reason) {
      if (job.status !== 'filtered') saveFilter(job.id, profile.id, reason);
    } else if (job.status === 'filtered') {
      requeueMatch(job.id, profile.id);
      requeued++;
    }
  }
  if (requeued) wakeScorer();
  return requeued;
}

/**
 * Postings the rules about unnamed employers judge differently now, scored again once (at startup):
 * - «Azienda non indicata» or «Sospetto» for it, but the publisher may leave the employer unnamed now (a new
 *   snapshot of the Albo informatico, a name added to the agency list): the note and the trust cap go;
 * - «Azienda non indicata» on what is known now to be an excerpt (Adzuna's text, cut at 500 characters);
 * - not «Sospetto», but the publisher is collecting CVs now (harvesting: the postings it put out since, and for an
 *   excerpt its whole postings leaving the employer unnamed too).
 */
export function requeueUnnamed(profile: Profile): number {
  let requeued = 0;
  const since = new Date(Date.now() - COMPANY_WINDOW_DAYS * 86_400_000).toISOString();
  const postings = new Map<string, number>();
  const hides = new Map<string, boolean>();
  for (const job of unnamedRuleMatches(profile.id, HARVEST_POSTINGS, since, TRUST_MIN)) {
    const facts = job.facts ? (JSON.parse(job.facts) as JobFacts) : null;
    const { employer, publisher } = employerOf({ company: job.company, facts, title: job.title });
    if (employer || !publisher) continue;
    const excerpt = isExcerpt(job);
    let again: boolean;
    if (mayHideEmployer(publisher, job.description ?? '')) {
      again = job.anonymous === 1;
    } else {
      if (!postings.has(publisher)) postings.set(publisher, companyPostings(publisher).length);
      if (!hides.has(publisher)) hides.set(publisher, hidesEmployers(publisher));
      again = harvesting(excerpt, postings.get(publisher)!, hides.get(publisher)!)
        ? (job.trust ?? 0) >= TRUST_MIN
        : excerpt && job.anonymous === 1;
    }
    if (!again) continue;
    requeueMatch(job.id, profile.id);
    requeued++;
  }
  if (requeued) {
    log(`[scorer] ${requeued} postings of ${profile.id} scored again: the rules about unnamed employers judge them differently now`);
    wakeScorer();
  }
  return requeued;
}

/** Postings held down for a licence or a qualification that the rules no longer read in them, scored again once (at startup) */
export function requeueMissing(profile: Profile): number {
  const again = missingRuleMatches(profile.id).filter((job) => !missingBlocking(`${job.title}\n${job.description ?? ''}`, profile.has));
  for (const job of again) requeueMatch(job.id, profile.id);
  if (again.length) {
    log(`[scorer] ${again.length} postings of ${profile.id} scored again: what they ask for is read differently now`);
    wakeScorer();
  }
  return again.length;
}

// ---- background activity (the status icon in the header) ---------------------------------------

let round: Round | null = null;
/** How long the last postings took to evaluate (ms), for the time estimate; kept across restarts */
const SAMPLES_KEY = 'scorer:samples';
let samples: number[] = parseSamples(getSetting(SAMPLES_KEY));

/** A paused source searches again this long after its pause ends */
const AFTER_PAUSE_MS = 5_000;

/** How long until a source's next scheduled search: the rest of its interval since the last run, or the end of a pause */
export function untilNextRun(source: Pick<Source, 'pollMinutes' | 'pausedUntil'>, lastRunAt: string | null | undefined, now = Date.now()): number {
  const rest = lastRunAt ? Date.parse(lastRunAt) + source.pollMinutes() * 60_000 - now : 0;
  const paused = source.pausedUntil?.() ?? 0;
  return Math.max(rest, paused > now ? paused - now + AFTER_PAUSE_MS : 0, 0);
}

/** When a source searches next: its last run plus its interval, or the end of a pause; null when off or searching */
export function nextRunAt(source: Source, lastRunAt: string | null | undefined): string | null {
  if (!source.enabled() || running.has(source.id)) return null;
  const now = Date.now();
  return new Date(now + untilNextRun(source, lastRunAt, now)).toISOString();
}

const lastRunOf = (id: SourceId) => sourceStatuses().find((r) => r.source === id)?.last_run_at;

/** Next scheduled search of any enabled source */
function nextSearchAt(): string | null {
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  const times = sources.map((s) => nextRunAt(s, rows.get(s.id)?.last_run_at)).filter((t) => t !== null).sort();
  return times[0] ?? null;
}

export function currentActivity(): Activity {
  const q = queueSnapshot(SOON_MS);
  round = reconcile(round, q, Date.now());
  return {
    at: Date.now(),
    queue: queueView(round, q, scorerState === 'llm-down', samples),
    waiting: q.waiting,
    searching: [...running],
    nextSearchAt: nextSearchAt(),
    companies: companyRefreshProgress(),
    transit: transitImportProgress(),
  };
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;
let lastPush = 0;
/** Sends the activity to the open pages, at most once a second */
export function pushActivity(): void {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = undefined;
    lastPush = Date.now();
    try {
      broadcast('activity', currentActivity());
    } catch (err) {
      log('[activity]', err instanceof Error ? err.message : err);
    }
  }, Math.max(0, lastPush + 1000 - Date.now()));
}

/** A new round from zero (after "Rivaluta tutto": the user expects the count to start again) */
export function restartRound(): void {
  round = null;
  pushActivity();
}

/**
 * A search asked for by the user (button or profile save) on an enabled source. Sources with a minimum gap
 * (LinkedIn) are skipped when they ran recently or are paused; the reason is returned.
 */
export function triggerPoll(source: Source): PollSkip | undefined {
  if (running.has(source.id)) return { id: source.id, reason: 'ricerca già in corso' };
  const paused = source.pausedUntil?.() ?? 0;
  if (paused) {
    const at = localTime(paused);
    return { id: source.id, reason: `in pausa fino alle ${at}` };
  }
  if (source.minManualGapMinutes) {
    const last = lastRunOf(source.id);
    const ago = last ? (Date.now() - Date.parse(last)) / 60_000 : Infinity;
    if (ago < source.minManualGapMinutes) {
      return { id: source.id, reason: `ultima ricerca ${Math.floor(ago)} min fa, riprova tra ${Math.ceil(source.minManualGapMinutes - ago)} min` };
    }
  }
  void pollSource(source);
  return undefined;
}

/**
 * A profile just created gets its first search at once, instead of at the next round of each source (up to an hour
 * later). Only in the running server: buildApp() alone, as in the tests, starts no searches
 */
export function pollForNewProfile(): void {
  if (loops.size === 0) return;
  for (const source of sources) if (source.enabled()) triggerPoll(source);
}

/**
 * Daily maintenance: a backup of the database and of the profiles, clean-up of old jobs, lookups and deleted
 * profiles, another try for failed scores
 */
export function startPruning(): void {
  const daily = () => {
    try {
      const path = dailyBackup(localDay(new Date()));
      if (path) log(`[backup] ${path}`);
    } catch (err) {
      log('[backup]', err instanceof Error ? err.message : err);
    }
    // The profiles and their CVs are copied too; deleted ones are kept 30 days
    try {
      const copy = backupProfiles(localDay(new Date()));
      if (copy) log(`[backup] ${copy}`);
      const purged = purgeDeletedProfiles();
      if (purged) log(`[profiles] ${purged} deleted or imported more than ${KEEP_DELETED_DAYS} days ago removed for good`);
    } catch (err) {
      log('[backup] profiles:', err instanceof Error ? err.message : err);
    }
    try {
      const { jobs, companies, about, places, areas, counters, ratings, placeReports } = pruneOld();
      if (jobs || companies || about || places || areas || counters || ratings || placeReports) {
        log(`[prune] removed ${jobs} old jobs, ${companies} company lookups, ${about} company summaries, ${places} place lookups, `
          + `${areas} area lookups, ${counters} past counters, ${ratings} old ratings, ${placeReports} place reports looked at`);
      }
      const retried = retryFailedScores();
      if (retried) {
        log(`[scorer] ${retried} failed matches queued again`);
        wakeScorer();
      }
    } catch (err) {
      log('[prune]', err);
    }
  };
  setTimeout(daily, 60_000);
  // Checked hourly: the backup is made once per day, the clean-up is cheap
  setInterval(daily, 3_600_000);
}

/** The day failed scores were last tried again (settings) */
const RETRIED_ON = 'scorer:retriedOn';

/**
 * Failed scores get one more try once a day, not at every hourly check of the daily maintenance: their cards would
 * go back to «in valutazione» every hour, and a profile with Claude would pay for each try. The number queued again
 */
export function retryFailedScores(at = new Date()): number {
  const day = localDay(at);
  if (getSetting(RETRIED_ON) === day) return 0;
  setSetting(RETRIED_ON, day);
  return requeueErrors(at.getTime(), [CLOUD_REFUSED, CLAUDE_REFUSED]);
}

/** Each source's pending timer, so a changed interval can set it again */
const timers = new Map<SourceId, ReturnType<typeof setTimeout>>();
const loops = new Map<SourceId, () => void>();

/** The interval of a source changed (Adzuna's slider): its next search follows it now, not after the old one */
export function reschedule(id: SourceId): void {
  const loop = loops.get(id);
  if (!loop || running.has(id)) return;
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(loop, 1000));
}

export function startPolling(): void {
  sources.forEach((source, i) => {
    // The clock is read again at least every 5 minutes: on Linux a timer stands still while the computer sleeps
    const later = (ms: number) => {
      const at = Date.now() + ms;
      timers.set(source.id, setTimeout(() => void (Date.now() < at ? later(at - Date.now()) : loop()), Math.min(ms, 5 * 60_000)));
    };
    const loop = async () => {
      // The source asked for a pause, the interval grew since this timer was set (Adzuna's slider), or a
      // search by hand ran meanwhile: wait for the rest instead of searching now
      const paused = (source.pausedUntil?.() ?? 0) > Date.now();
      const rest = untilNextRun(source, lastRunOf(source.id));
      if (paused || rest > 60_000) {
        later(rest);
        return;
      }
      await pollSource(source).catch((err) => log(`[${source.id}]`, err));
      // The next run after the interval, or after a pause the run ran into
      later(Math.max(source.pollMinutes() * 60_000, untilNextRun(source, lastRunOf(source.id))));
    };
    loops.set(source.id, () => void loop());
    // Resume the schedule from the last run or the end of a pause (restarts don't trigger an extra poll),
    // and stagger the sources so they don't all start at once
    later(untilNextRun(source, lastRunOf(source.id)) + 2000 + i * 15_000);
  });
}

// ---- scoring ---------------------------------------------------------------

let wake: (() => void) | undefined;
export function wakeScorer(): void {
  wake?.();
  pushActivity();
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
/** Since when the LLM doesn't answer while jobs wait for it (null: fine, or nothing waiting) */
let downSince: number | null = null;
export const llmDownSince = () => downSince;

export async function runScorer(): Promise<never> {
  // Failed alerts are retried on their own timer: a slow Telegram never holds up the scoring
  setInterval(() => void sweepAlerts().catch((err) => log('[telegram]', err)), 5 * 60_000);
  for (;;) {
    // On a full disk not even the failure can be saved: the postings stay in the queue, and the server up
    await scoreQueue().catch((err) => {
      if (!diskFull(err)) throw err;
      log('[scorer]', err instanceof Error ? err.message : err);
    });
    await sleep(5 * 60_000);
  }
}

/** The queue, one posting after the other; it only ends when something can't be saved */
async function scoreQueue(): Promise<never> {
  checkRoom();
  for (;;) {
    pushActivity();
    // The profiles whose AI can't answer now wait: the local one is down, or their key on the internet failed
    const localUp = await llmHealthy();
    // Postings of the profiles that use the AI on this computer wait for it (one on the internet may go on meanwhile)
    const waitsHere = !localUp && nextPendingMatch(listProfiles().filter((p) => usesCloud(p.id)).map((p) => p.id)) !== undefined;
    downSince = waitsHere ? downSince ?? Date.now() : null;
    if (localUp && trialDue()) {
      scorerState = 'scoring';
      await tryModel();
      continue;
    }
    const next = nextPendingMatch(profilesWaitingForAi(localUp));
    if (!next) {
      if (waitsHere) {
        if (scorerState !== 'llm-down') broadcast('status', {});
        scorerState = 'llm-down';
        await sleep(30_000);
        continue;
      }
      scorerState = 'idle';
      // Nothing to score: read the details of older jobs that don't have them yet
      if (await backfillFacts()) continue;
      await sleep(pendingCount() > 0 ? 30_000 : 60_000);
      continue;
    }
    scorerState = 'scoring';
    const { job, profileId } = next;
    const startedAt = Date.now();
    const model = currentModel();
    // Put back to wait for its source: nothing to count or show yet
    if ((await processMatch(next, scorerDeps)) === 'deferred') continue;
    const after = getMatch(job.id, profileId);
    // Out of the queue (scored, filtered or given up): one more done in the round. Put aside: not yet.
    if (after && after.status !== 'pending') {
      if (round) round.done++;
      if (after.status === 'scored') {
        samples = addSample(samples, Date.now() - startedAt);
        setSetting(SAMPLES_KEY, JSON.stringify(samples));
        if (!usesCloud(profileId)) noteSpeed(model, Date.now() - startedAt);
      }
    }
    broadcast('match', after);
    broadcast('status', { pending: pendingCount() });
  }
}

/** What the scorer's step needs from outside the database: passed in, so tests can use fakes */
export interface MatchDeps {
  getProfile(id: string): Profile | undefined;
  /** The source a job came from (asked for the whole description when only a snippet is stored) */
  source(id: SourceId): Source | undefined;
  /** The AI's judgement of the job for the profile: details, company check, distance, the model, the fixed rules */
  judge(job: JobRow, profile: Profile, next: PendingMatch): Promise<Score>;
  /** A score was saved: the alert, if wanted, goes out in the background */
  notify(jobId: string, profile: Profile): void;
  /** The model that judges the profile's postings (saved with each score) */
  model(profileId: string): string;
}

const scorerDeps: MatchDeps = {
  getProfile,
  source: (id) => sources.find((s) => s.id === id),
  // Its LLM requests go before background work's, to the profile's AI; a later attempt starts from another seed
  judge: (job, profile, next) => withProfileLlm(profile.id, { priority: 'scoring', attempt: next.attempts }, () => judgeMatch(job, profile)),
  // The bell counts it at once (#262); the alert is sent in the background: a slow Telegram doesn't hold up the next job,
  // and a bell that can't be written (a full disk) doesn't lose the alert
  notify: (jobId, profile) => {
    void maybeNotify(jobId, profile).catch((err) => log('[telegram]', err));
    notePosting(jobId, profile);
  },
  model: (profileId) => cloudRoute(profileId)?.model ?? currentModel(),
};

/** The profiles whose AI can't answer now: the AI on this computer is down, or their key on the internet failed */
function profilesWaitingForAi(localUp: boolean): string[] {
  return listProfiles().filter((p) => (usesCloud(p.id) ? !cloudReady(p.id) : !localUp)).map((p) => p.id);
}

/**
 * The AI's judgement of a job for a profile: its details, the company check, the distance, what the profile's
 * ratings taught, the model and the fixed rules. Scoring never spends a Brave search or the AI's summary of the
 * employer: a posting that fits gets them afterwards, and is judged once more, before its score is saved, when they
 * changed what the AI is told.
 */
export async function judgeMatch(job: JobRow, profile: Profile): Promise<Score> {
  // Details first: they say who the employer is, which the company check looks up
  if (job.facts_at === null || job.facts_v < FACTS_VERSION) await readFacts(job);
  const check = await checkCompany(getJob(job.id) ?? job, profile.location.searchWhere);
  // The workplace the card shows (the company with one site, the shop near the place the posting names, …)
  const distance = await storedDistance(job, profile);
  setDistance(job.id, profile.id, distance?.km ?? null, distance?.precise ?? false);
  const taste = await tasteFor(profile, getJob(job.id) ?? job);
  const judge = (c: CompanyCheck | null) => judgeJob(getJob(job.id) ?? job, profile, c, describeDistance(distance), undefined, taste);
  const score = await judge(check);
  const fits = score.score >= SCORE_OK && score.trust >= TRUST_MIN;
  const fuller = fits ? await completeCompany(getJob(job.id) ?? job, profile.location.searchWhere, check) : null;
  return fuller ? judge(fuller) : score;
}

/**
 * One match out of the queue: the whole description from its source when only a snippet is stored, the rule
 * filters, then the AI. 'deferred': put back to wait (its source is paused, or reading the description failed
 * once). 'done': scored, filtered, given up, or back in a few minutes after an AI hiccup (up to LLM_MAX_ATTEMPTS).
 */
export async function processMatch(next: PendingMatch, deps: MatchDeps): Promise<'done' | 'deferred'> {
  const { job, profileId } = next;
  try {
    const profile = deps.getProfile(profileId);
    if (!profile) throw new Error(`profilo ${profileId} non trovato`);

    // The rule filters never apply to a job the user added by hand: they chose it
    const chosen = job.source === 'manual' || next.query === CHOSEN_BY_USER;
    // What the rules can tell already (place, remote abroad, words in the title): such a job doesn't
    // wait for its description
    const early = chosen ? null : filterJob(job, profile);
    const source = deps.source(job.source);
    const detailsWanted = (job.description ?? '').length < 300
      && (job.details_tried_at === null || (job.details_failures > 0 && job.details_failures < DETAILS_MAX_FAILURES));
    // A source turned off isn't asked for anything: its jobs are judged on what is stored
    if (!early && source?.details && source.enabled() && detailsWanted) {
      try {
        const full = clip((await source.details(job.source_id)) ?? '', MAX_TEXT);
        recordDetailsAttempt(job.id, true);
        if (full) {
          job.description = full;
          setJobDescription(job.id, full);
        }
      } catch (err) {
        // Paused or rate limited: try this job again later instead of judging it on the title alone
        if (err instanceof SourcePausedError) {
          deferMatch(next, spreadAfter(err.until));
          return 'deferred';
        }
        // Other failures: one more try later, then judge it on the title
        if (recordDetailsAttempt(job.id, false) < DETAILS_MAX_FAILURES) {
          log(`[${job.source}] details for ${job.id} failed: ${err instanceof Error ? err.message : err}`);
          deferMatch(next, 30 * 60_000);
          return 'deferred';
        }
      }
    }
    // The full description can contain excluded keywords the snippet didn't show
    const reason = early ?? (chosen ? null : filterJob(job, profile));
    if (reason) {
      saveScorerFilter(next, reason);
    } else {
      const score = await deps.judge(job, profile, next);
      // Dropped when the profile was saved or a rescore started while scoring
      if (saveScore(next, score, PROMPT_VERSION, deps.model(profile.id))) deps.notify(job.id, profile);
      else log(`[scorer] ${job.id}: profile changed while scoring, result dropped`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // The profile's AI on the internet can't work now (its key, its credit, its company busy) or changed meanwhile: the
    // posting waits without spending a try (a paused profile, cloudAi.ts; a changed one goes with its new choice)
    if (err instanceof CloudKeyError || err instanceof CloudBusyError || err instanceof CloudChangedError) {
      log(`[scorer] ${job.id}: ${message} (waiting for the AI on the internet)`);
      deferMatch(next, 60_000);
      return 'deferred';
    }
    // LLM restarting, reloading the model or answering badly: try again in 5 minutes,
    // and only give up after LLM_MAX_ATTEMPTS
    const attempts = err instanceof LlmTransientError ? deferAttempt(next, 5 * 60_000) : undefined;
    if (attempts !== undefined && attempts < LLM_MAX_ATTEMPTS) log(`[scorer] ${job.id}: ${message} (attempt ${attempts}, retrying in 5 min)`);
    else saveError(next, message);
  }
  return 'done';
}

/** Read and store a job's details (pay, CCNL…). A failure doesn't stop the scoring: LLM hiccups are tried again later. */
async function readFacts(job: JobRow): Promise<void> {
  try {
    const others = job.company ? companyPostings(job.company).map((p) => p.title).filter((t) => t !== job.title) : [];
    const forOthers = job.company ? publishesForOthers(job.company) : false;
    saveFacts(job.id, await extractFacts(job, others, forOthers), FACTS_VERSION);
  } catch (err) {
    log(`[facts] ${job.id}: ${err instanceof Error ? err.message : err}`);
    // The details are the job's, for every profile: a profile's AI on the internet failing on them (a refusal, its
    // key) doesn't mark them unreadable, the AI on this computer may still read them
    if (!(err instanceof LlmTransientError) && !onCloud()) saveFacts(job.id, null, FACTS_VERSION);
  }
}

/** One job without details, while idle (nothing to score, and nobody else waiting for the AI); true when one was done */
async function backfillFacts(): Promise<boolean> {
  const job = nextJobWithoutFacts(FACTS_VERSION);
  if (!job || !llmIdle() || !(await llmHealthy())) return false;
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

export { notifyKey } from './bot.ts';

// At most ALERTS_PER_HOUR automatic alerts per hour to each Telegram chat (a profile with a channel of its own
// doesn't wait for another's); the ones over the cap are not sent one by one but marked in the database and
// counted in a single "N more" message per hour (the channel shouldn't flood; a restart doesn't lose them).
const ALERTS_PER_HOUR = 10;
const HOUR = 3_600_000;
/** When the alerts of the last hour went, by chat */
const sentAt = new Map<string, number[]>();
/** When each chat last got its "N more" message */
const lastSummaryAt = new Map<string, number>();
const chatKey = (profile: Profile) => chatOf(profile) ?? '';

/** The alerts sent to a chat in the last hour (the older ones forgotten) */
function sentLastHour(chat: string, now: number): number[] {
  const recent = (sentAt.get(chat) ?? []).filter((t) => now - t <= HOUR);
  sentAt.set(chat, recent);
  return recent;
}

/** May one more alert go to this chat now? */
export const alertRoom = (chat: string, now = Date.now()) => sentLastHour(chat, now).length < ALERTS_PER_HOUR;

/** An alert went to this chat */
export const alertSent = (chat: string, now = Date.now()) => void sentLastHour(chat, now).push(now);

/** Alerts on their way now: the sweep doesn't send them too */
const leaving = new Set<string>();

async function maybeNotify(jobId: string, profile: Profile): Promise<void> {
  const key = `${profile.id} ${jobId}`;
  if (leaving.has(key)) return;
  leaving.add(key);
  await notifyOne(jobId, profile).finally(() => leaving.delete(key));
}

async function notifyOne(jobId: string, profile: Profile): Promise<void> {
  const match = getMatch(jobId, profile.id);
  // Not wanted (hidden, too old…), or it goes in the daily summary: nothing to send, nor to try again
  if (!alertWanted(match, profile) || profile.notify.digestHour !== undefined) {
    if (match) clearNotifyError(jobId, profile.id);
    return;
  }
  try {
    if (!alertRoom(chatKey(profile))) {
      markNotifyDeferred(jobId, profile.id);
      return;
    }
    await sendJobAlert(match, profile);
    alertSent(chatKey(profile));
    broadcast('match', getMatch(jobId, profile.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log('[telegram]', message, '(will retry)');
    // (on a full disk it can't be written, and the mark saveScore left is enough to try again)
    if (!diskFull(err)) markNotifyFailed(jobId, profile.id, message);
  }
}

let sweeping = false;

/** Retry failed alerts and send the hourly "N more" summary (every 5 minutes) */
async function sweepAlerts(): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const profile of listProfiles()) {
      for (const jobId of failedAlerts(profile.id)) {
        await maybeNotify(jobId, profile);
        // Telegram still failing: leave the rest for the next round instead of waiting on each one
        if (getMatch(jobId, profile.id)?.notifiedAt === null && failedAlerts(profile.id).includes(jobId)) break;
      }
    }
  } finally {
    sweeping = false;
  }
  // The chats due a summary, chosen before sending: profiles sharing a chat each get theirs in the same round
  const started = Date.now();
  const before = new Map(lastSummaryAt);
  const due = (chat: string) => started - (before.get(chat) ?? 0) >= HOUR;
  for (const profileId of profilesWithDeferredAlerts()) {
    const profile = getProfile(profileId);
    if (profile && !due(chatKey(profile))) continue;
    // Only the ones still worth a mention (not sent since, not acted on), counted before sending
    const jobIds = deferredAlerts(profileId);
    if (!jobIds.length || !profile?.notify.telegram || !telegramReady(profile)) {
      clearDeferredAlerts(profileId, jobIds);
      continue;
    }
    try {
      await sendTelegram(`📬 Altri ${jobIds.length} annunci adatti: aprili in Job Radar`, undefined, chatOf(profile));
      clearDeferredAlerts(profileId, jobIds);
      lastSummaryAt.set(chatKey(profile), Date.now());
    } catch (err) {
      log('[telegram]', err instanceof Error ? err.message : err, '(summary, will retry)');
    }
  }
}
