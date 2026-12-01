import { TRUST_MIN } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';

export type Bucket = 'inbox' | 'saved' | 'applied' | 'hidden' | 'filtered';

export function bucket(m: Match): Bucket {
  if (m.userState !== 'new') return m.userState;
  return m.status === 'filtered' ? 'filtered' : 'inbox';
}

/** Scored jobs by score first, then the ones still waiting, then errors */
export function order(m: Match): number {
  if (m.status === 'scored') return 1000 + (m.score ?? 0);
  if (m.status === 'pending') return 500;
  return 0;
}

/** Town or district of a job: the first part of its location ("Corciano, Umbria, Italia" -> "Corciano") */
export function placeOf(m: Match): string {
  const first = (m.location ?? '').split(/[,(]/)[0]!.trim();
  return first || 'Non indicata';
}

export interface Filters {
  bucket: Bucket;
  minScore: number;
  track: string;
  place: string;
  query: string;
  hideFluff: boolean;
}

export interface Filtered {
  list: Match[];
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
    if (q && !`${m.title} ${m.company ?? ''} ${m.location ?? ''}`.toLowerCase().includes(q)) continue;
    if (inbox && m.status === 'scored' && (m.score ?? 0) < f.minScore) hiddenByScore++;
    else if (inbox && f.hideFluff && m.trust !== null && m.trust < TRUST_MIN) hiddenFluff++;
    else list.push(m);
  }
  list.sort((a, b) => order(b) - order(a) || b.firstSeenAt.localeCompare(a.firstSeenAt));
  return { list, hiddenByScore, hiddenFluff };
}
