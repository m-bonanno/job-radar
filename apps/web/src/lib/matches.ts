import { TRUST_MIN } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';
import { INBOX_DAYS } from './constants.ts';

export type Bucket = 'inbox' | 'saved' | 'applied' | 'hidden' | 'filtered' | 'old';

/** Jobs found before this leave "Da vedere" for the archive (recomputed every minute is plenty) */
let cutoff = { at: 0, iso: '' };
function oldBefore(): string {
  const now = Date.now();
  if (now - cutoff.at > 60_000) cutoff = { at: now, iso: new Date(now - INBOX_DAYS * 86_400_000).toISOString() };
  return cutoff.iso;
}

export function bucket(m: Match): Bucket {
  if (m.userState !== 'new') return m.userState;
  if (m.status === 'filtered') return 'filtered';
  return m.firstSeenAt < oldBefore() ? 'old' : 'inbox';
}

/** The date a card shows: when it was posted, else when it was found */
export const dateOf = (m: Match) => m.postedAt ?? m.firstSeenAt;

/** Scored jobs by score first, then the ones still waiting, then errors */
export function order(m: Match): number {
  if (m.status === 'scored') return 1000 + (m.score ?? 0);
  if (m.status === 'pending') return 500;
  return 0;
}

/** A pending match put off until later (not next in the AI queue): the time it is retried */
export function deferredUntil(m: Match): Date | undefined {
  if (m.status !== 'pending' || !m.retryAfter) return undefined;
  const at = new Date(m.retryAfter);
  return at.getTime() > Date.now() ? at : undefined;
}

/** Town or district of a job: the first part of its location ("Rho, Lombardia, Italia" -> "Rho") */
export function placeOf(m: Match): string {
  const first = (m.location ?? '').split(/[,(]/)[0]!.trim();
  return first || 'Non indicata';
}

export type Sort = 'score' | 'recent';

export interface Filters {
  bucket: Bucket;
  sort: Sort;
  /** Inbox jobs first seen after this are listed first, as new since the last visit */
  since: string | null;
  minScore: number;
  track: string;
  place: string;
  query: string;
  hideFluff: boolean;
  /** Max distance from home in km, 0 = any (jobs with no known distance always pass) */
  maxKm: number;
  /** Only the jobs sent to Telegram */
  sentOnly?: boolean;
  /** Jobs opened in this visit: still listed when a new score puts them under minScore or the trust filter */
  keep?: Set<string>;
}

export interface Filtered {
  list: Match[];
  /** How many jobs at the top of the list are new since the last visit */
  fresh: number;
  /** Jobs that pass every other filter but score below minScore */
  hiddenByScore: number;
  /** Jobs that pass every other filter but look unreliable */
  hiddenFluff: number;
}

/** Apply every filter in one pass, counting what the score and trust filters hide */
export function filterMatches(matches: Match[], f: Filters): Filtered {
  const q = f.query.trim().toLowerCase();
  const inbox = f.bucket === 'inbox';
  const list: Match[] = [];
  let hiddenByScore = 0;
  let hiddenFluff = 0;
  for (const m of matches) {
    if (bucket(m) !== f.bucket) continue;
    if (f.track !== 'all' && m.track !== f.track) continue;
    if (f.place !== 'all' && placeOf(m) !== f.place) continue;
    if (f.maxKm > 0 && m.distanceKm !== null && m.distanceKm > f.maxKm) continue;
    if (q && !`${m.title} ${m.company ?? ''} ${m.employer ?? ''} ${m.employerAbout ?? ''} ${m.location ?? ''}`.toLowerCase().includes(q)) continue;
    if (f.sentOnly && !m.notifiedAt) continue;
    // A job sent to Telegram is always found here, even if a later rescore put it under the filters. So is
    // one opened in this visit: scored while its details are being read, it doesn't vanish with them
    if (m.notifiedAt || f.keep?.has(m.jobId)) list.push(m);
    else if (inbox && m.status === 'scored' && (m.score ?? 0) < f.minScore) hiddenByScore++;
    else if (inbox && f.hideFluff && m.trust !== null && m.trust < TRUST_MIN) hiddenFluff++;
    else list.push(m);
  }
  const isNew = (m: Match) => inbox && f.since !== null && m.firstSeenAt > f.since;
  const sentAt = (m: Match) => m.application?.at ?? m.firstSeenAt;
  const byOrder = f.bucket === 'applied'
    ? (a: Match, b: Match) => sentAt(b).localeCompare(sentAt(a))
    : f.sort === 'recent'
    ? (a: Match, b: Match) => dateOf(b).localeCompare(dateOf(a))
    // Same score: the posting that names its employer first
    : (a: Match, b: Match) => order(b) - order(a) || Number(Boolean(b.employer)) - Number(Boolean(a.employer))
      || b.firstSeenAt.localeCompare(a.firstSeenAt);
  list.sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || byOrder(a, b));
  const fresh = list.filter(isNew).length;
  return { list, fresh, hiddenByScore, hiddenFluff };
}

export function countBuckets(matches: Match[]): Record<Bucket, number> {
  const c: Record<Bucket, number> = { inbox: 0, saved: 0, applied: 0, hidden: 0, filtered: 0, old: 0 };
  for (const m of matches) c[bucket(m)]++;
  return c;
}

/** Numbers for the summary line above the list: very good ones, new in the last day (above the score filter), sent */
export function summarize(matches: Match[], greatFrom: number, minScore: number): { great: number; today: number; sent: number } {
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  let great = 0;
  let today = 0;
  let sent = 0;
  for (const m of matches) {
    if (bucket(m) !== 'inbox') continue;
    if (m.status === 'scored' && (m.score ?? 0) >= greatFrom) great++;
    if (m.firstSeenAt >= dayAgo && (m.status !== 'scored' || (m.score ?? 0) >= minScore)) today++;
    if (m.notifiedAt) sent++;
  }
  return { great, today, sent };
}

export interface ListItem {
  m: Match;
  /** After the first posting of an anonymous publisher: how many more of its postings are folded */
  more?: { key: string; publisher: string; count: number };
}

/**
 * Postings that don't name the employer, by the same publisher (an agency or a job site), are folded
 * under the best one: twenty anonymous postings of one recruiter don't push everything else down.
 * `open` lists the publishers the user unfolded.
 */
export function foldPublishers(list: Match[], open: Set<string>): ListItem[] {
  const keyOf = (m: Match) => (m.publisher && !m.employer ? m.publisher.toLowerCase() : null);
  const counts = new Map<string, number>();
  for (const m of list) {
    const k = keyOf(m);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const seen = new Set<string>();
  const items: ListItem[] = [];
  for (const m of list) {
    const k = keyOf(m);
    if (!k || (counts.get(k) ?? 0) < 2 || open.has(k)) {
      items.push({ m });
      continue;
    }
    if (seen.has(k)) continue;
    seen.add(k);
    items.push({ m, more: { key: k, publisher: m.publisher!, count: counts.get(k)! - 1 } });
  }
  return items;
}

