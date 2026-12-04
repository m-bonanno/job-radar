import type { UpdateStatus } from '../api.ts';
import { timeAgo } from './format.ts';

// «Aggiornamenti» in Stato (#58): whether this is the newest Job Radar, as the server learnt it from GitHub once a
// day, and how to update this copy.

/** Updates a copy of the repository run with Docker: the newest release, then the usual start */
export const UPDATE_COMMAND = './scripts/update.sh';

export interface UpdateView {
  /** The dot: green for the newest version, amber for a newer one out */
  tone: 'good' | 'mid' | '';
  text: string;
  /** The new version's notes */
  notes: { url: string; label: string } | null;
  /** How to update: the command to type in the project's folder, the page to download from, or the guide */
  command: string | null;
  download: string | null;
  guide: string | null;
  /** When it was last asked, or why it didn't work */
  note: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

/** The section's lines, for this copy's version */
export function updateView(u: UpdateStatus, version: string, now = Date.now()): UpdateView {
  const none = { notes: null, command: null, download: null, guide: null };
  if (!u.enabled) {
    return { ...none, tone: '', text: 'Il controllo degli aggiornamenti è spento (UPDATE_CHECK=false nel file .env).', note: '' };
  }
  const ago = u.checkedAt ? timeAgo(u.checkedAt, now) : '';
  const note = u.error
    ? `Ultimo controllo ${ago}, non riuscito. ${u.error} Riprovo più tardi.`
    : `${ago ? `Ultimo controllo ${ago}. ` : ''}Una volta al giorno Job Radar chiede a GitHub il numero dell'ultima versione, senza mandare niente di tuo.`;
  const latest = u.latest;
  if (!latest) {
    const text = u.error ? 'Non so ancora se c\'è una versione nuova.' : 'Il primo controllo si fa pochi minuti dopo l\'avvio.';
    return { ...none, tone: '', text, note };
  }
  if (u.devBuild) {
    return { ...none, tone: '', text: `Versione di sviluppo: l'ultima pubblicata è la ${latest.version}.`, note };
  }
  if (!u.newer) return { ...none, tone: 'good', text: `Quella installata è l'ultima versione (${version}).`, note };
  return {
    tone: 'mid',
    text: `È disponibile la versione ${latest.version}, uscita il ${day(latest.publishedAt)}. Quella installata è la ${version}.`,
    notes: { url: latest.url, label: `Cosa cambia nella ${latest.version}` },
    command: u.how === 'script' ? UPDATE_COMMAND : null,
    download: u.how === 'download' ? u.howUrl : null,
    guide: u.how === 'guide' ? u.howUrl : null,
    note,
  };
}
