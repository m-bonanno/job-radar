import type { MatchStatus } from '../api.ts';

// «Aggiungi un annuncio» (jobs/AddJob.tsx). A profile with no AI at all (#229) adds a posting from its link only: the
// server reads the page's own data, while pasted text needs an AI to be read.

/** «Aggiungi» can be pressed: a link, or (with an AI) the pasted text */
export const canAdd = (text: string, url: string, noAi: boolean): boolean => Boolean(url.trim() || (!noAi && text.trim()));

/** Said once the posting is added: whether the AI is scoring it, or there is no score without one */
export function addedText(title: string, status: MatchStatus, noAi: boolean): string {
  if (noAi) return `Aggiunto: «${title}». Lo trovi tra gli annunci da vedere, senza punteggio.`;
  return status === 'pending'
    ? `Aggiunto: «${title}». L'AI lo sta valutando: lo trovi tra gli annunci.`
    : `Aggiunto: «${title}». Lo trovi tra gli annunci.`;
}
