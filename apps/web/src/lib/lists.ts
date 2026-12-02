import type { Match } from '../api.ts';
import { listedWhole } from './matches.ts';

// Keeping the lists on screen in step with the server: pure functions, tested with the server's tests

export const keyOf = (m: Match) => `${m.profileId}|${m.jobId}`;

/** The new list, reusing the objects of the jobs that didn't change (their cards don't redraw) */
export function reuse(prev: Match[], next: Match[]): Match[] {
  const old = new Map(prev.map((m) => [keyOf(m), m]));
  return next.map((n) => {
    const o = old.get(keyOf(n));
    return o && JSON.stringify(o) === JSON.stringify(n) ? o : n;
  });
}

/**
 * The fetched list, reusing the objects that didn't change and keeping the ones the user changed while the
 * request was on its way (`touched`: when each was last changed here): a "Salva" is never undone by an older
 * list, a job put back from the archive doesn't vanish. Jobs `held` (opened in this visit, by job id) stay
 * too when the server has filed them in the archive meanwhile (their days in "Da vedere" ran out).
 */
export function mergeList(
  prev: Match[], next: Match[], startedAt: number, touched: Map<string, number>, now = Date.now(), held: ReadonlySet<string> = new Set(),
): Match[] {
  const old = new Map(prev.map((m) => [keyOf(m), m]));
  const list = next.map((n) => {
    const o = old.get(keyOf(n));
    if (!o) return n;
    if ((touched.get(keyOf(n)) ?? 0) > startedAt) return o;
    return JSON.stringify(o) === JSON.stringify(n) ? o : n;
  });
  const have = new Set(next.map(keyOf));
  for (const o of prev) {
    if (have.has(keyOf(o))) continue;
    if (held.has(o.jobId) || ((touched.get(keyOf(o)) ?? 0) > startedAt && listedWhole(o, now))) list.push(o);
  }
  return list;
}

/** The list with this match replaced, or added when it now belongs to the lists held whole (e.g. saved from the archive) */
export function upsert(list: Match[], m: Match, now = Date.now()): Match[] {
  const i = list.findIndex((x) => keyOf(x) === keyOf(m));
  if (i === -1) return listedWhole(m, now) ? [...list, m] : list;
  const next = list.slice();
  next[i] = m;
  return next;
}
