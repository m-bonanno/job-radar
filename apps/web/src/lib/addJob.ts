import type { Match } from '../api.ts';

// «Aggiungi un annuncio» (jobs/AddJob.tsx). A profile with no AI at all (#229) adds a posting from its link only: the
// server reads the page's own data, while pasted text needs an AI to be read.

/** «Aggiungi» can be pressed: a link, or (with an AI) the pasted text */
export const canAdd = (text: string, url: string, noAi: boolean): boolean => Boolean(url.trim() || (!noAi && text.trim()));

/**
 * Said once the posting is added, from the match the server returned: a posting already stored keeps where the person
 * put it (Salvati, Candidature, hidden) and the score it had; a new one is being scored, or has no score without an AI
 */
export function addedText(m: Pick<Match, 'title' | 'status' | 'score' | 'userState'>, noAi: boolean): string {
  const added = `Aggiunto: «${m.title}».`;
  if (m.userState === 'saved') return `${added} Era già tra i Salvati: lo trovi lì.`;
  if (m.userState === 'applied') return `${added} Era già tra le Candidature: lo trovi lì.`;
  if (m.userState === 'hidden') return `${added} L'avevi nascosto: lo trovi in Archivio, tra i «Nascosti da te».`;
  if (m.score !== null) return `${added} Lo trovi tra gli annunci.`;
  if (noAi) return `${added} Lo trovi tra gli annunci da vedere, senza punteggio.`;
  return m.status === 'pending' ? `${added} L'AI lo sta valutando: lo trovi tra gli annunci.` : `${added} Lo trovi tra gli annunci.`;
}
