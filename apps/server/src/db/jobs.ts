import { cleanPlace, isAuthorizedAgency, isExcerptText, isPartTime } from '../../../../shared/rules.ts';
import { aggregatorOf } from '../../../../shared/sources.ts';
import type { JobFacts } from '../../../../shared/types.ts';
import { log } from '../log.ts';
import { clip, dedupKey, fewMarks, MAX_TEXT, mayBeSameText, normalize, textKey } from '../text.ts';
import { localDay } from '../time.ts';
import type { RawJob, SourceId } from '../types.ts';
import { daysAgo, now } from './clock.ts';
import { db } from './connection.ts';
import { listedOver } from './expiry.ts';
import { requeueMatch } from './matches.ts';
import { peopleCount } from './users.ts';

// The postings found by the sources, one row each; a duplicate (the same opening seen again, under the same name or
// with the same text under another) points to its twin

const DEDUP_DAYS = 30;
/** Longest text kept of a posting besides its description (MAX_TEXT): each is a line long */
const MAX_LINE = 1000;
/** Characters a duplicate's whole text must add to its twin's excerpt to replace it (not just formatting) */
const TWIN_TEXT_GAIN = 200;

export interface JobRow {
  id: string;
  source: SourceId;
  source_id: string;
  title: string;
  company: string | null;
  location: string | null;
  description: string | null;
  url: string;
  posted_at: string | null;
  salary: string | null;
  contract: string | null;
  duplicate_of: string | null;
  first_seen_at: string;
  details_tried_at: string | null;
  details_failures: number;
  facts: string | null;
  facts_at: string | null;
  facts_v: number;
  full_text?: number;
  /** The employer's lookups key ("name|town"), set by the company check; null without a named employer */
  company_key?: string | null;
  /** The last day to apply this copy's source states (YYYY-MM-DD), and when it says this copy closed (expiry.ts) */
  apply_by?: string | null;
  closed_at?: string | null;
  via?: string | null;
}

type PostingText = Pick<JobRow, 'source' | 'description' | 'full_text'>;

/**
 * Whether two postings with one title and town are one opening. A staffing agency has many under one title, each for
 * another client: there the texts must agree too, unless both are the few lines two sites give (maybe two parts of one)
 */
function sameOpening(company: string | null | undefined, a: PostingText, b: PostingText): boolean {
  const lines = (t: PostingText) => t.full_text !== 1 && isExcerptText(t.source, (t.description ?? '').trim().length);
  return !isAuthorizedAgency(company) || mayBeSameText(a.description, b.description) || (a.source !== b.source && lines(a) && lines(b));
}

/**
 * Insert a job if unseen. Returns the stored row and whether it was new. A job stored with only an
 * excerpt gets the whole text when the source now sends it (read again by the AI once, like a page read).
 * `twinUpdated`: the job is a duplicate whose whole text replaced its twin's excerpt (the twin is scored again).
 */
export function upsertJob(job: RawJob): { row: JobRow; isNew: boolean; twinUpdated?: boolean } {
  const id = `${job.source}:${job.sourceId}`;
  // A link from a source is kept only as a web address (never javascript:, data: or file:)
  if (!/^https?:\/\//i.test(job.url)) job = { ...job, url: '' };
  // A text without end would slow down all that searches it
  const cut = (text: string | undefined) => text && fewMarks(text).slice(0, MAX_LINE);
  job = {
    ...job, title: cut(job.title)!, company: cut(job.company), description: job.description && clip(fewMarks(job.description), MAX_TEXT),
    postedAt: cut(job.postedAt), salary: cut(job.salary), contract: cut(job.contract),
    // A place with no town in it («,», «Da remoto · ,») is stored without the stray separators (#238)
    location: cleanPlace(cut(job.location)) ?? undefined,
  };
  const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
  if (existing) {
    // Older releases took every opening of an agency under one title for the same: one hidden so gets its own card now
    const hiddenBy = existing.duplicate_of && getJob(existing.duplicate_of);
    if (hiddenBy && !sameOpening(existing.company, existing, hiddenBy)) {
      db.prepare('UPDATE jobs SET duplicate_of = NULL, first_seen_at = ? WHERE id = ?').run(now(), id);
      Object.assign(existing, getJob(id));
    }
    // A last day to apply stated now, or moved (each copy keeps its own: expiry.ts reads them together)
    if (job.applyBy && job.applyBy !== existing.apply_by) db.prepare('UPDATE jobs SET apply_by = ? WHERE id = ?').run(job.applyBy, id);
    if (job.via) setJobVia(id, job.via);
    if (!job.fullText || existing.full_text === 1) return { row: existing, isNew: false };
    const text = job.description?.trim() ?? '';
    const stored = (existing.description ?? '').trim().length;
    if (isExcerptText(existing.source, stored) && text.length > stored) {
      const profiles = setFullText(id, text);
      log(`[jobs] ${id}: whole text from ${job.source} (${text.length} characters), scored again for ${profiles.length} profile(s)`);
    } else {
      // Short enough to have been whole already (only the formatting differs): nothing to judge again
      db.prepare('UPDATE jobs SET full_text = 1 WHERE id = ?').run(id);
    }
    return { row: getJob(id)!, isNew: false };
  }

  // Same title and company seen recently (on another source, or reposted): a duplicate (dedupKey).
  // Older twins don't count: a job reposted months later is a new opening.
  const key = dedupKey(id, job.title, job.company, job.location);
  const since = daysAgo(DEDUP_DAYS);
  const opening = textKey(job.title, job.location, job.description);
  // freehire lists only open postings: one there again after it closed is a new opening. Not what it took from a site that
  // only gathers others' postings, nor one whose own last day is past: those stay with the closed one, as other sites' copies
  const today = localDay(new Date());
  const open = job.source === 'freehire' && !aggregatorOf(job.via) && !(job.applyBy && job.applyBy < today);
  const text = job.description?.trim() ?? '';
  const mine: PostingText = { source: job.source as SourceId, description: text, full_text: job.fullText ? 1 : 0 };
  const alike = (column: 'dedup_key' | 'text_key', value: string) => (db.prepare(
    `SELECT id, source, description, full_text FROM jobs
     WHERE ${column} = ? AND duplicate_of IS NULL AND first_seen_at >= ? AND (NOT ? OR ${listedOver('jobs')} IS NOT TRUE)`,
  ).all(value, since, open ? 1 : 0, today) as unknown as (PostingText & { id: string })[]).find((j) => sameOpening(job.company, mine, j));
  // With several people at home a posting added by hand stays on its own: what one of them pastes can be a private
  // message, and the twin's text is everyone's
  const twin = job.source === 'manual' && peopleCount() > 1 ? undefined
    // The same title, town and opening words under another name (a job board's copy of a company's posting, one
    // text spread under several names) or none: the same posting too
    : alike('dedup_key', key) ?? (opening ? alike('text_key', opening) : undefined);
  // The duplicate brings the whole text (a source that gives it, or a posting pasted by hand) and the twin
  // has only an excerpt (Jooble's snippet of the same Indeed or Subito posting): the twin, the one listed
  // and scored, takes the text and is judged again
  const twinUpdated = Boolean(twin && (job.fullText || job.source === 'manual') && twin.full_text !== 1
    && text.length >= (twin.description ?? '').trim().length + TWIN_TEXT_GAIN);
  if (twin && twinUpdated) {
    const profiles = setFullText(twin.id, text);
    log(`[jobs] ${twin.id}: whole text from its twin ${id} (${text.length} characters), scored again for ${profiles.length} profile(s)`);
  }

  db.prepare(
    `INSERT INTO jobs (id, source, source_id, title, company, company_norm, location, description, url,
                       posted_at, salary, contract, dedup_key, text_key, duplicate_of, first_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, job.source, job.sourceId, job.title, job.company ?? null, job.company ? normalize(job.company) : null,
    job.location ?? null, job.description ?? null, job.url, job.postedAt ?? null, job.salary ?? null,
    job.contract ?? null, key, opening, twin?.id ?? null, now(),
  );
  db.prepare('UPDATE jobs SET part_time = ?, full_text = ?, apply_by = ?, via = ? WHERE id = ?')
    .run(isPartTime({ ...job, contract: job.contract ?? null, description: job.description ?? null }) ? 1 : 0, job.fullText ? 1 : 0,
      job.applyBy ?? null, job.via ?? null, id);
  return { row: db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as JobRow, isNew: true, twinUpdated };
}


export function getJob(id: string): JobRow | undefined {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
}

/** The first copy a site gave of a posting added by hand: the card of the others at home, however many sites have it */
export function firstCopy(id: string): JobRow | undefined {
  return db.prepare('SELECT * FROM jobs WHERE duplicate_of = ? ORDER BY first_seen_at, rowid LIMIT 1').get(id) as JobRow | undefined;
}

/**
 * Whether a profile has the same opening on another card too: one it added by hand (`byHand`), or one a site gave. With
 * several people at home the two are kept apart (upsertJob)
 */
export function onAnotherCard(job: JobRow, profileId: string, byHand: boolean): boolean {
  return (db.prepare(
    `SELECT j.source, j.description, j.full_text FROM jobs j JOIN matches m ON m.job_id = j.id AND m.profile_id = ?
     WHERE j.dedup_key = (SELECT dedup_key FROM jobs WHERE id = ?) AND j.id <> ? AND (j.source = 'manual') = ?
       AND j.first_seen_at >= ? AND ${listedOver()} IS NOT TRUE`,
  ).all(profileId, job.id, job.id, byHand ? 1 : 0, daysAgo(DEDUP_DAYS), localDay(new Date())) as unknown as PostingText[])
    .some((j) => sameOpening(job.company, job, j));
}

/** Store the details read off a posting; null = extraction failed (not tried again) */
export function saveFacts(id: string, facts: JobFacts | null, version: number): void {
  db.prepare('UPDATE jobs SET facts = ?, facts_at = ?, facts_v = ? WHERE id = ?')
    .run(facts ? JSON.stringify(facts) : null, now(), version, id);
}

/** A job whose details were never read, or read with an older prompt (scored jobs, newest first) */
export function nextJobWithoutFacts(version: number): JobRow | undefined {
  // The + keeps SQLite off the index on the status: it would walk every scored match for each posting
  return db.prepare(
    `SELECT * FROM jobs j WHERE (j.facts_at IS NULL OR j.facts_v < ?)
       AND EXISTS (SELECT 1 FROM matches m WHERE m.job_id = j.id AND +m.status = 'scored')
     ORDER BY j.facts_at IS NOT NULL, j.first_seen_at DESC LIMIT 1`,
  ).get(version) as JobRow | undefined;
}

/** Where the source took the posting from, when it says (freehire's search, and its daily answer for older postings) */
export function setJobVia(id: string, via: string): void {
  db.prepare('UPDATE jobs SET via = ? WHERE id = ? AND via IS NOT ?').run(via, id, via);
}

export function setJobDescription(id: string, description: string): void {
  db.prepare('UPDATE jobs SET description = ? WHERE id = ?').run(description, id);
  const job = getJob(id);
  if (job) db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?').run(isPartTime(job) ? 1 : 0, id);
}

/**
 * The posting's full text, read from its own page when the source gave only an excerpt: it replaces the
 * excerpt, the details and the address (when none was found) are read again and every profile's match goes back to
 * the AI once
 */
export function setFullText(id: string, text: string): string[] {
  db.prepare(`UPDATE jobs SET description = ?, full_text = 1, facts = NULL, facts_at = NULL,
    posting_checked_at = CASE WHEN posting_lat IS NOT NULL THEN posting_checked_at END WHERE id = ?`).run(text, id);
  const job = getJob(id);
  if (job) db.prepare('UPDATE jobs SET part_time = ? WHERE id = ?').run(isPartTime(job) ? 1 : 0, id);
  const profiles = (db.prepare(`SELECT profile_id FROM matches WHERE job_id = ? AND status IN ('scored', 'pending')`).all(id) as { profile_id: string }[])
    .map((r) => r.profile_id);
  for (const p of profiles) requeueMatch(id, p);
  return profiles;
}

/** Remember a full-description fetch; returns the failures in a row so far */
export function recordDetailsAttempt(id: string, ok: boolean): number {
  db.prepare(
    `UPDATE jobs SET details_tried_at = ?, details_failures = ${ok ? '0' : 'details_failures + 1'} WHERE id = ?`,
  ).run(now(), id);
  return ok ? 0 : (db.prepare('SELECT details_failures AS n FROM jobs WHERE id = ?').get(id) as { n: number }).n;
}
