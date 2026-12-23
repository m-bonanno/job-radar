import { nextInList } from './a11y.ts';

/**
 * Which posting is open in a list. The one chosen (it is in the address); beside the list (`wide`) there is always one:
 * the last shown while it is there, the next one once it has left (saved, hidden, filtered out), the first to begin with.
 * On a narrow screen nothing opens by itself. `held`: a posting that has left the list with something being written in it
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
