import type { UpdateInstall, UpdateStatus } from '../api.ts';
import { timeAgo } from './format.ts';

// «Aggiornamenti» (#58): whether this is the newest Job Radar, as the server learnt it from GitHub once a day or
// when asked («Controlla adesso», #261), and how to update this copy: the desktop app with one click, «Aggiorna
// ora» (#113). In Stato, and in the panel of the button next to the logo (#261), for whoever manages Job Radar.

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
  /** The desktop app: «Aggiorna ora» and how it goes */
  install: InstallView | null;
  /** When it was last asked, or why it didn't work */
  note: string;
}

/** «Aggiorna ora» in the desktop app */
export interface InstallView {
  /** The button is offered: not while an update is under way */
  button: boolean;
  /** How it goes or went; '' before the button is pressed */
  text: string;
  /** How far the download is, in percent, while downloading */
  percent: number | null;
  /** It didn't work: the text is a warning */
  failed: boolean;
  /** The releases page is offered, to download the new version by hand */
  download: boolean;
}

/** The button and how the update goes, from what the app told the server */
export function installView(i: UpdateInstall | null): InstallView {
  const idle = { button: true, text: '', percent: null, failed: false, download: false };
  if (!i) return idle;
  switch (i.state) {
    case 'checking':
      return { ...idle, button: false, text: 'Cerco la nuova versione…' };
    case 'downloading':
      return { ...idle, button: false, text: 'Scarico la nuova versione…', percent: i.percent ?? 0 };
    case 'installing':
      return { ...idle, button: false, text: 'Installo la nuova versione: Job Radar si riavvia da solo e questa pagina torna tra poco.' };
    case 'none':
      return { ...idle, failed: true, text: 'La nuova versione non è ancora pronta da scaricare per questo computer: riprova tra un po\'.' };
    case 'failed':
      return { ...idle, failed: true, download: true, text: `L'aggiornamento non è riuscito${i.error ? ` (${i.error})` : ''}.` };
  }
}

const day = (iso: string) => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

/** The section's lines, for this copy's version */
export function updateView(u: UpdateStatus, version: string, now = Date.now()): UpdateView {
  const none = { notes: null, command: null, download: null, guide: null, install: null };
  if (!u.enabled) {
    // Plain words first, the file and the line as an aside (#248)
    const where = u.how === 'app'
      ? 'nel file delle impostazioni, nella cartella dei dati (Impostazioni → App sul computer)'
      : 'nel file delle impostazioni (UPDATE_CHECK=false nel file .env)';
    return { ...none, tone: '', text: `Il controllo degli aggiornamenti è spento ${where}.`, note: '' };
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
    install: u.how === 'app' ? installView(u.install) : null,
    note,
  };
}

/**
 * The newer version to install, if any (the same rule as the section's amber line): the gear's amber dot and the
 * step at the top of Stato (#160). Never for a development build, nor with the check off.
 */
export function newerVersion(u: UpdateStatus): string | null {
  return u.enabled && u.latest && !u.devBuild && u.newer ? u.latest.version : null;
}

/** The button next to the logo (#261): its name for a screen reader and the tooltip, and its amber mark */
export interface UpdatesButton {
  label: string;
  /** A newer version is out (the same rule as the section's amber line) */
  mark: boolean;
}
export function updatesButton(u: UpdateStatus): UpdatesButton {
  const newer = newerVersion(u);
  return newer ? { label: `Aggiornamenti: c'è la versione ${newer}`, mark: true } : { label: 'Aggiornamenti', mark: false };
}

/** What «Controlla adesso» says once GitHub answered (or the last answer, from under a minute ago, stands) */
export function checkedText(u: UpdateStatus): string {
  if (u.error) return u.error;
  const newer = newerVersion(u);
  if (newer) return `C'è la versione ${newer}.`;
  return u.latest ? 'Nessuna versione nuova: hai già l\'ultima.' : 'GitHub non ha ancora una versione da proporre.';
}
