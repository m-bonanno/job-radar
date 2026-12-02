import type { CoverLetter } from '../api.ts';

/** The cover letter on screen: as last saved, and as being edited */
export interface LetterState {
  letter: CoverLetter | null;
  draft: CoverLetter | null;
}

/** Edits on screen that aren't saved yet */
export const isDirty = ({ letter, draft }: LetterState): boolean =>
  Boolean(draft && letter && (draft.subject !== letter.subject || draft.email !== letter.email || draft.message !== letter.message));

/**
 * The posting was loaded again (it was scored, or scored again after a profile change): take the letter
 * it carries, unless that would throw away edits not saved yet, or put an older letter (or none, from a
 * load that started before the letter was written) in place of the one on screen.
 */
export function syncLetter(state: LetterState, loaded: CoverLetter | null): LetterState {
  if (isDirty(state)) return state;
  if (state.letter && (!loaded || loaded.updatedAt <= state.letter.updatedAt)) return state;
  return { letter: loaded, draft: loaded };
}
