import { activityLines, aiState, type ActivityLine, type AiState } from '../../../../shared/activity.ts';
import { isPrivateChat, UI_PASSWORD_MIN } from '../../../../shared/rules.ts';
import type { Activity, AiSetup, Profile, SourceHealth, SourceStatus, Status, StatusProblem } from '../api.ts';
import { SOURCE_LABEL } from './constants.ts';
import { clock, plural, timeAgo } from './format.ts';
import { isSlow, speedText } from './modelDownload.ts';
import type { SectionId, SectionTab } from './sections.ts';
import { newerVersion } from './updates.ts';

// «Stato»'s lines that need more than a label: the AI (still to install is a step, not a breakdown) and Telegram
// (a profile with a chat of its own gets its alerts without the channel of Impostazioni). Each problem is said once
// (#311): what «Cosa non funziona» and «Da completare» say at the top, the parts below leave out. No DOM: tested in Node.

/** «Cosa non funziona» names it already (a source, a version, a profile) */
export const named = (problems: readonly StatusProblem[], words: string) => problems.some((p) => p.text.includes(words));
/** «Cosa non funziona» has a problem fixed in this subject of Impostazioni */
export const broken = (problems: readonly StatusProblem[], section: SectionId) => problems.some((p) => p.action?.section === section);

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

const AI_TEXT: Record<Exclude<AiState, 'setup'>, StatusLine> = {
  down: { tone: 'bad', text: 'Non risponde: riprovo da solo' },
  working: { tone: 'mid', text: 'Sta valutando gli annunci' },
  ready: { tone: 'good', text: 'Pronta' },
  off: { tone: '', text: 'Spenta: gli annunci arrivano senza punteggio' },
};

/**
 * The AI's line in «Stato», the same rule as the status icon's (aiState); none when it is said above: a problem, a step to
 * take, or «Adesso» with the postings it is on or that wait for it (`now`)
 */
export function aiLine(state: AiState, problems: readonly StatusProblem[], now: readonly ActivityLine[]): StatusLine | null {
  if (state === 'setup' || broken(problems, 'modello') || now.some((l) => l.id === 'queue')) return null;
  return AI_TEXT[state];
}

/**
 * «Adesso»: what is going on. Not what is said above it: the AI out of reach for long or still to install, no source on
 */
export function nowLines(a: Activity, live: boolean, state: AiState, problems: readonly StatusProblem[]): ActivityLine[] {
  const told = state === 'setup' || (state === 'off' && a.queue.phase === 'llm-down') || (state === 'down' && broken(problems, 'modello'));
  return activityLines(told ? { ...a, queue: { ...a.queue, phase: 'idle' } } : a, live, SOURCE_LABEL, clock).filter((l) => l.id !== 'nosource');
}

/** The sources on whose last search failed: not a problem yet for a day, but not all is well either */
export const failingSources = (sources: readonly SourceStatus[]) => sources.filter((s) => s.enabled && s.health.state === 'failing');
/** The sources on, when all of them are paused: nothing broke, but nothing is searched either */
export const allPaused = (sources: readonly SourceStatus[]) => {
  const on = sources.filter((s) => s.enabled);
  return on.every((s) => s.health.state === 'paused') ? on : [];
};

/** Switched on, with somebody to search for or not */
export const isOn = (s: Pick<SourceStatus, 'enabled' | 'health'>) => s.enabled || s.health.state === 'unused';

/**
 * «3 accese su 5, 1 in pausa»: how many sources are on and, in amber, what slows some down, unless `problems` name them
 * all already; then it isn't green either. None that searches: null
 */
export function sourcesCount(sources: readonly SourceStatus[], problems: readonly StatusProblem[] = []): Pick<StatusLine, 'tone' | 'text'> | null {
  if (!sources.some((s) => s.enabled)) return null;
  const on = sources.filter(isOn);
  const untold = (s: SourceStatus) => !named(problems, s.label);
  const slow = (state: SourceHealth['state'], one: string, many: string) => {
    const these = on.filter((s) => s.health.state === state);
    return these.some(untold) ? [on.length === 1 ? one : plural(these.length, one, many)] : [];
  };
  const slowed = [...slow('paused', 'in pausa', 'in pausa'), ...slow('partial', 'funziona in parte', 'funzionano in parte')];
  return {
    tone: slowed.length ? 'mid' : on.every(untold) ? 'good' : '',
    text: [`${plural(on.length, 'accesa', 'accese')} su ${sources.length}`, ...slowed].join(', '),
  };
}

/** «Fonti» in «Stato»: one that doesn't work and isn't said above, else how many are on; none on is a step, said there */
export function sourcesLine(sources: readonly SourceStatus[], problems: readonly StatusProblem[]): StatusLine | null {
  const untold = failingSources(sources).map((s) => s.label).filter((label) => !named(problems, label));
  if (untold.length) {
    return { tone: 'bad', text: `${new Intl.ListFormat('it').format(untold)} non ${untold.length === 1 ? 'funziona' : 'funzionano'}.` };
  }
  const count = sourcesCount(sources, problems);
  return count && { ...count, text: `${count.text}.` };
}

/** The AI to install: what is missing, and the button to where it is done */
const STEP: Record<Exclude<AiSetup, 'off'>, Pick<StatusLine, 'text' | 'action'>> = {
  'no-ollama': {
    text: 'Manca Ollama, il programma gratuito che fa funzionare l\'AI su questo computer (o non è aperto): senza AI gli annunci si '
      + 'trovano ma non si valutano.',
    action: { label: 'Installa l\'AI', tab: 'settings', section: 'modello' },
  },
  'no-model': {
    text: 'Manca il modello dell\'AI: senza, gli annunci si trovano ma non si valutano.',
    action: { label: 'Scarica il modello', tab: 'settings', section: 'modello' },
  },
};

/**
 * «Da completare» at the top of «Stato»: the steps still to take before Job Radar works, each with its button. Not
 * problems (nothing broke): the AI to install, and every source switched off (nothing is searched). `desktop`: the
 * desktop app, seen in its window or from another device (a short password is changed in its «Dal telefono»). `unused`:
 * the source on with nobody to search for, said with its row's words when no other is on
 */
export function steps(
  state: AiState, setup: AiSetup | null, sourcesOn: boolean, weakPassword = false, desktop: 'window' | 'elsewhere' | null = null,
  unused?: Pick<SourceStatus, 'label' | 'health'>,
): StatusLine[] {
  const list: StatusLine[] = [];
  if (state === 'setup' && setup && setup !== 'off') list.push({ tone: 'mid', ...STEP[setup] });
  if (!sourcesOn) {
    const why = unused ? `${unused.label} è ${unused.health.label.replace(/^./, (c) => c.toLowerCase())}` : 'Nessuna fonte di annunci è accesa';
    list.push({
      tone: 'mid', text: `${why}, quindi Job Radar non cerca niente.`,
      action: { label: unused ? 'Accendi un\'altra fonte' : 'Accendi una fonte', tab: 'settings', section: 'fonti' },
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
 * (steps), and then a newer version, with which nothing is broken (out for a month, it is a problem: said there)
 */
export function stepsLeft(
  s: Status, activity: Activity | undefined, desktop: 'window' | 'elsewhere' | null,
): { blocking: StatusLine[]; todo: StatusLine[] } {
  const ai = aiState((activity ?? s.activity).queue.phase, s.llm.healthy, s.llm.setup);
  const unused = s.sources.find((x) => x.health.state === 'unused');
  const blocking = steps(ai, s.llm.setup, s.sources.some((x) => x.enabled), s.weakPassword, desktop, unused);
  const newer = newerVersion(s.update);
  const update = newer && named(s.problems, newer) ? null : updateStep(newer);
  return { blocking, todo: update ? [...blocking, update] : blocking };
}

/** The AI on this computer in «Stato»: its speed, with the way to do something about it when it is slow (#248, #370) */
export function speedLine({ msPerPosting, measuring }: Pick<Status['llm'], 'msPerPosting' | 'measuring'>): StatusLine {
  if (measuring) return { tone: '', text: 'Sto misurando la velocità con un annuncio inventato.' };
  if (msPerPosting === null) return { tone: '', text: 'La velocità si vede dopo i primi annunci.' };
  if (!isSlow(msPerPosting)) return { tone: '', text: `Circa ${speedText(msPerPosting)} per annuncio.` };
  return {
    tone: 'mid', text: `Lenta: circa ${speedText(msPerPosting)} per annuncio.`,
    action: { label: 'Che cosa puoi fare', tab: 'settings', section: 'modello' },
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
