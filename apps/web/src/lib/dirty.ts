import { useEffect } from 'react';

// Edits on screen that aren't saved yet (the profile, a cover letter): leaving the section, switching
// profile or closing the page asks first instead of throwing them away.

const owners = new Set<string>();

export function setDirty(owner: string, dirty: boolean): void {
  if (dirty) owners.add(owner);
  else owners.delete(owner);
}

export const hasUnsaved = () => owners.size > 0;

/** true when there is nothing to lose, or the user agrees to lose it */
export function confirmLeave(): boolean {
  return !hasUnsaved() || window.confirm('Ci sono modifiche non salvate: se continui le perdi. Vuoi continuare?');
}

/** Register a component's unsaved state for as long as it is on screen */
export function useDirty(owner: string, dirty: boolean): void {
  useEffect(() => {
    setDirty(owner, dirty);
    return () => setDirty(owner, false);
  }, [owner, dirty]);
}
