import { aiState, type AiState } from '../../../../shared/activity.ts';
import { isPrivateChat, UI_PASSWORD_MIN } from '../../../../shared/rules.ts';
import type { Activity, AiSetup, Profile, Status } from '../api.ts';
import { timeAgo } from './format.ts';
import type { SectionId, SectionTab } from './sections.ts';
import { newerVersion } from './updates.ts';

// «Stato»'s lines that need more than a label: the AI (still to install is a step, not a breakdown) and Telegram
// (a profile with a chat of its own gets its alerts without the channel of Impostazioni). No DOM: tested in Node.

/** Where a line's button takes the person */
export interface StatusAction {
  label: string;
  tab: SectionTab;
  section: SectionId;
}

export interface StatusLine {
  /** The dot: good (green), mid (amber, a step to take), bad (red), '' (grey, off) */
  tone: 'good' | 'mid' | 'bad' | '';
  text: string;
  action?: StatusAction;
}

const SETUP_TEXT: Record<AiSetup, string> = {
  'no-ollama': 'Da installare: manca Ollama, il programma gratuito che fa funzionare l\'AI su questo computer (o non è aperto).',
  'no-model': 'Da completare: manca il modello che valuta gli annunci.',
};

const AI_TEXT: Record<Exclude<AiState, 'setup'>, StatusLine> = {
  down: { tone: 'bad', text: 'Non risponde: riprovo da solo' },
  working: { tone: 'mid', text: 'Sta valutando gli annunci' },
  ready: { tone: 'good', text: 'Pronta' },
};

/** The AI's line in «Stato», the same rule as the strip's (aiState) */
export function aiLine(state: AiState, setup: AiSetup | null): StatusLine {
  if (state === 'setup' && setup) {
    return {
      tone: 'mid', text: SETUP_TEXT[setup],
      action: { label: setup === 'no-ollama' ? 'Installa l\'AI' : 'Scarica il modello', tab: 'settings', section: 'modello' },
    };
  }
  return AI_TEXT[state === 'setup' ? 'down' : state];
}

const STEP_TEXT: Record<AiSetup, string> = {
  'no-ollama': 'Manca Ollama, il programma gratuito che fa funzionare l\'AI su questo computer: senza AI gli annunci si trovano ma non si valutano.',
  'no-model': 'Manca il modello dell\'AI: senza, gli annunci si trovano ma non si valutano.',
};

/**
 * «Da completare» at the top of «Stato»: the steps still to take before Job Radar works, each with its button. Not
 * problems (nothing broke): the AI to install, and every source switched off (nothing is searched). `desktop`: the
 * desktop app, seen in its window or from another device (a short password is changed in its «Dal telefono»)
 */
export function steps(
  state: AiState, setup: AiSetup | null, sourcesOn: boolean, weakPassword = false, desktop: 'window' | 'elsewhere' | null = null,
): StatusLine[] {
  const list: StatusLine[] = [];
  if (state === 'setup' && setup) list.push({ tone: 'mid', text: STEP_TEXT[setup], action: aiLine(state, setup).action });
  if (!sourcesOn) {
    list.push({
      tone: 'mid', text: 'Nessuna fonte di annunci è accesa, quindi Job Radar non cerca niente.',
      action: { label: 'Accendi una fonte', tab: 'settings', section: 'fonti' },
    });
  }
  // The desktop app changes it in Impostazioni → «Dal telefono» (#163), from its own window only
  if (weakPassword && desktop) {
    const short = `La password per entrare dal telefono è corta: scegline una di almeno ${UI_PASSWORD_MIN} caratteri`;
    list.push(desktop === 'window'
      ? { tone: 'mid', text: `${short}.`, action: { label: 'Cambiala', tab: 'settings', section: 'telefono' } }
      : { tone: 'mid', text: `${short} dal computer di Job Radar, in Impostazioni → Dal telefono.` });
  } else if (weakPassword) {
    // Set in the .env file, not in a page: no button, the sentence says where, plain words first (#248)
    list.push({
      tone: 'mid',
      text: `La password per entrare dagli altri dispositivi è corta: scrivine una di almeno ${UI_PASSWORD_MIN} caratteri nel `
        + 'file delle impostazioni (UI_PASSWORD nel file .env), poi riavvia Job Radar.',
    });
  }
  return list;
}

/**
 * A newer Job Radar out (newerVersion): a step at the top of «Stato», to its «Aggiornamenti» (#160). The button says
 * where it goes: the update itself is done there (#248)
 */
export function updateStep(version: string | null): StatusLine | null {
  if (!version) return null;
  return {
    tone: 'mid', text: `È uscita la versione ${version} di Job Radar.`,
    action: { label: 'Come aggiornare', tab: 'status', section: 'aggiornamenti' },
  };
}

/**
 * All that «Da completare» lists, counted by the index of Impostazioni too: `blocking`, what Job Radar can't work without
 * (steps), and then a newer version, with which nothing is broken
 */
export function stepsLeft(
  s: Status, activity: Activity | undefined, desktop: 'window' | 'elsewhere' | null,
): { blocking: StatusLine[]; todo: StatusLine[] } {
  const ai = aiState((activity ?? s.activity).queue.phase, s.llm.healthy, s.llm.setup);
  const blocking = steps(ai, s.llm.setup, s.sources.some((x) => x.enabled), s.weakPassword, desktop);
  const update = updateStep(newerVersion(s.update));
  return { blocking, todo: update ? [...blocking, update] : blocking };
}

/** Over this, the AI is slow enough to suggest a lighter model (the advice in Modello AI says «più di un minuto») */
export const SLOW_MS = 60_000;

/** The AI's speed in «Stato»: slow over a minute a posting, with the way to a lighter model (#248) */
export function speedLine(msPerPosting: number | null): StatusLine {
  if (msPerPosting === null) return { tone: '', text: 'La velocità si vede dopo i primi annunci.' };
  const seconds = Math.max(1, Math.round(msPerPosting / 1000));
  if (msPerPosting <= SLOW_MS) return { tone: '', text: `Circa ${seconds} secondi per annuncio.` };
  return {
    tone: 'mid', text: `Lento: circa ${seconds} secondi per annuncio.`,
    action: { label: 'Prova un modello più leggero', tab: 'settings', section: 'modello' },
  };
}

/**
 * Under «Tutto funziona» (#248): the last search of any source, the AI and the alerts, in a few words («Ultima ricerca
 * 5 min fa · AI pronta · avvisi attivi»). Only what is known: no searches yet, no AI line while it works on others
 */
export function allGoodFacts(lastSearch: string | null, ai: AiState, alerts: boolean, now = Date.now()): string {
  const parts: string[] = [];
  if (lastSearch) {
    const ago = timeAgo(lastSearch, now);
    parts.push(`Ultima ricerca ${ago === 'ora' ? 'un momento fa' : ago}`);
  }
  if (ai === 'ready') parts.push('AI pronta');
  else if (ai === 'working') parts.push('AI al lavoro');
  if (alerts) parts.push('avvisi attivi');
  return parts.join(' · ');
}

/** How to go back to a copy of the database: the guide, in English (stop, replace the file, start again) */
export const RESTORE_GUIDE_URL = 'https://github.com/m-bonanno/job-radar/blob/main/docs/install.md#backups-and-moving';

/**
 * The same steps in a few words. The database keeps its latest changes in two files beside it (-wal, -shm): left
 * there, they would be laid over the older copy and spoil it, so they go too
 */
export const RESTORE_STEPS = 'Per usare una copia: spegni Job Radar, mettila al posto del file job-radar.db (nella cartella dei '
  + 'dati), cancella i file job-radar.db-wal e job-radar.db-shm se ci sono, poi riaccendilo.';

/**
 * Telegram in «Stato», for the profile on screen: connected when its alerts have somewhere to go (its own chat or
 * channel, else the channel of Impostazioni), and what is missing otherwise
 */
export function telegramLine(t: Status['telegram'], profile?: Pick<Profile, 'name' | 'notify'>): StatusLine {
  if (!t.token) {
    return {
      tone: '', text: 'Non collegato: il bot che manda gli avvisi si crea in Impostazioni.',
      action: { label: 'Collega Telegram', tab: 'settings', section: 'telegram' },
    };
  }
  if (profile?.notify.chatId) {
    return {
      tone: 'good',
      text: isPrivateChat(profile.notify.chatId)
        ? `Collegato: gli avvisi di ${profile.name} arrivano nella chat privata con il bot.`
        : `Collegato: gli avvisi di ${profile.name} arrivano nel canale scelto nel Profilo.`,
    };
  }
  if (t.configured) return { tone: 'good', text: 'Collegato' };
  return profile
    ? {
      tone: 'mid', text: `Il bot c'è, ma gli avvisi di ${profile.name} non hanno ancora dove arrivare.`,
      action: { label: 'Scegli dove nel Profilo', tab: 'profile', section: 'avvisi' },
    }
    : {
      tone: 'mid', text: 'Il bot c\'è, ma manca dove mandare gli avvisi.',
      action: { label: 'Scegli il canale', tab: 'settings', section: 'telegram' },
    };
}
