import { nextInList } from './a11y.ts';
import type { Bucket } from './matches.ts';
import { jobFromHash, listHash, pageOf, type JobList } from './nav.ts';

/**
 * Which posting is open in a list. The one chosen (it is in the address); beside the list (`wide`) there is always one:
 * the last shown while it is there, the next one once it has left (saved, hidden, filtered out), the first to begin with.
 * On a narrow screen nothing opens by itself. `held`: a posting open though the list doesn't have it (heldPosting)
 */
export function openPosting({ wide, chosen, last, held, before, ids }: {
  wide: boolean;
  chosen: string | null;
  last: string | null;
  held: string | null;
  /** The list as it was last drawn, and as it is now */
  before: readonly string[];
  ids: readonly string[];
}): string | null {
  const there = (id: string | null): id is string => id !== null && (id === held || ids.includes(id));
  if (there(chosen)) return chosen;
  if (!wide) return null;
  if (there(last)) return last;
  return (last === null ? undefined : nextInList(before, ids, last)) ?? ids[0] ?? null;
}

/** The list as it was last drawn, and the posting open then: `held` when the list didn't have it */
export interface Drawn { bucket: Bucket; ids: readonly string[]; open: string | null; held: boolean }

/** The open posting that left the list with something being written in it, or that a link opened from further down the archive */
export const heldPosting = (was: Drawn, ids: readonly string[], unsaved: boolean): string | null =>
  (was.open !== null && !ids.includes(was.open) && (was.held || unsaved) ? was.open : null);

/**
 * The posting the address names in the list on screen. A window made narrow keeps the list in sight: one that opened by
 * itself beside it (`auto`) becomes a sheet over it only when something is being written in it
 */
export const chosenPosting = ({ hash, view, wide, auto, unsaved }: {
  hash: string; view: JobList; wide: boolean; auto: boolean; unsaved: boolean;
}): string | null => (pageOf(hash) === listHash(view) && (wide || !auto || unsaved) ? jobFromHash(hash) : null);

/**
 * What the address needs once the list is drawn: to name the posting open beside it (`follow`), or to give up the one
 * whose sheet closed because it left the list (`leave`)
 */
export const addressNeeds = ({ wide, chosen, shown }: { wide: boolean; chosen: string | null; shown: string | null }): 'follow' | 'leave' | null => {
  if (wide) return shown !== chosen ? 'follow' : null;
  return chosen !== null && shown === null ? 'leave' : null;
};

/**
 * Whether the browser's «Indietro» or «Avanti», from the posting `shown` to an address naming `next`, would lose what
 * isn't saved: not when it stays open, beside the list also for an address that names none
 */
export const losesUnsaved = ({ next, shown, wide, auto, unsaved }: {
  next: string | null; shown: string | null; wide: boolean; auto: boolean; unsaved: boolean;
}): boolean => unsaved && (wide ? next !== null && next !== shown : auto || next !== shown);
