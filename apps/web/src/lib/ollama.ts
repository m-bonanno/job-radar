import type { ActionMessage } from '../hooks/useAction.ts';
import type { ModelsState } from '../api.ts';

// How to install and open Ollama, the AI on this computer for an install without Docker (#113), on the system Job
// Radar runs on (not the one the page is open on: a phone, maybe). Plain data, tested in apps/web/test.

/** Ollama's own download page, for Windows and Mac (opened by the person, never fetched by the app) */
export const OLLAMA_DOWNLOAD = 'https://ollama.com/download';

/** Ollama's install command on Linux */
export const OLLAMA_LINUX_INSTALL = 'curl -fsSL https://ollama.com/install.sh | sh';

export interface InstallStep {
  text: string;
  /** Followed by the link to Ollama's download page */
  link?: boolean;
  /** To paste in the terminal */
  command?: string;
}

/** The steps to install Ollama on the system Job Radar runs on; the page adds «Riprova» after them */
export function ollamaSteps(os: ModelsState['os']): InstallStep[] {
  switch (os) {
    case 'windows':
      return [
        { text: 'Scarica Ollama per Windows (serve Windows 10 o 11 aggiornato):', link: true },
        { text: 'Apri il file scaricato (OllamaSetup.exe) e segui i passi: non servono i permessi di amministratore.' },
        {
          text: "Ollama si avvia da solo e resta acceso: la sua icona è in basso a destra, vicino all'orologio "
            + '(se non la vedi, premi la freccia ^).',
        },
      ];
    case 'mac':
      return [
        { text: 'Scarica Ollama per Mac (serve macOS 14 o più recente):', link: true },
        { text: 'Apri il file scaricato e trascina Ollama nella cartella Applicazioni.' },
        {
          text: 'Apri Ollama da Applicazioni: se il Mac chiede conferma o la password, accetta. '
            + 'La sua icona compare in alto, nella barra dei menu.',
        },
      ];
    case 'linux':
      return [
        {
          text: 'Apri il terminale, incolla questo comando (Ctrl+Maiusc+V) e premi Invio. Chiede la password del computer, '
            + 'che mentre la scrivi non si vede:',
          command: OLLAMA_LINUX_INSTALL,
        },
        {
          text: 'Se risponde che curl non c\'è, installalo prima con questo (su Ubuntu e Mint), poi incolla di nuovo il comando sopra:',
          command: 'sudo apt install curl',
        },
        { text: 'Ollama resta acceso da solo, anche dopo un riavvio.' },
      ];
    default:
      return [
        { text: 'Installa Ollama sul computer dove gira Job Radar:', link: true },
        { text: 'Aprilo e lascialo acceso.' },
      ];
  }
}

/** How to open Ollama when it is installed (it answered here before) but not open now */
export function openStep(os: ModelsState['os']): InstallStep {
  switch (os) {
    case 'windows':
      return { text: 'Cerca «Ollama» nel menu Start e aprilo: la sua icona compare vicino all\'orologio.' };
    case 'mac':
      return { text: 'Apri Ollama da Applicazioni: la sua icona compare in alto, nella barra dei menu.' };
    case 'linux':
      return { text: 'Riavvia il computer, oppure incolla questo comando nel terminale e premi Invio:', command: 'sudo systemctl start ollama' };
    default:
      return { text: 'Apri Ollama sul computer dove gira Job Radar e lascialo acceso.' };
  }
}

/** What «Riprova» says: still off, or on (and, with no model yet, what comes next) */
export function retryMessage(state: ModelsState): ActionMessage {
  if (state.off) {
    return {
      ok: false,
      text: state.answered
        ? 'Ollama non risponde ancora: se l\'hai appena aperto, aspetta qualche secondo e riprova.'
        : 'Ollama non risponde ancora: se l\'hai appena installato, aspetta qualche secondo e riprova.',
    };
  }
  return { ok: true, text: state.current === null ? 'Ollama risponde: ora scarica il modello consigliato.' : 'Ollama risponde.' };
}
