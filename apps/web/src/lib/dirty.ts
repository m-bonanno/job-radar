import { useEffect } from 'react';

// Edits on screen that aren't saved yet (the profile, a cover letter): leaving the section or switching profile
// asks first, in a dialog of the page (App.tsx), instead of throwing them away; closing the page asks the browser.

const owners = new Set<string>();

export function setDirty(owner: string, dirty: boolean): void {
  if (dirty) owners.add(owner);
  else owners.delete(owner);
}

/** Anything on the page, or only the edits of `owner` */
export const hasUnsaved = (owner?: string) => (owner ? owners.has(owner) : owners.size > 0);

/** What the dialog asks before unsaved edits are lost */
export const LEAVE = {
  title: 'Uscire senza salvare?',
  text: 'Ci sono modifiche non salvate: se esci le perdi.',
  confirm: 'Sì, esci senza salvare',
  cancel: 'Resta',
} as const;

/** Runs `leave` at once when there is nothing to lose; otherwise hands it to `ask`, to run only on a yes */
export function whenSaved(leave: () => void, ask: (leave: () => void) => void): void {
  if (hasUnsaved()) ask(leave);
  else leave();
}

/** Register a component's unsaved state for as long as it is on screen */
export function useDirty(owner: string, dirty: boolean): void {
  useEffect(() => {
    setDirty(owner, dirty);
    return () => setDirty(owner, false);
  }, [owner, dirty]);
}
