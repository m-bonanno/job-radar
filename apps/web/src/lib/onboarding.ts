import type { SectionId, SectionTab } from './sections.ts';

// What a new install still needs, shown above the jobs: «Per iniziare» while a required step is open, then the
// optional ones still open («Per completare»), which can be hidden. The same steps, in the same order, as «Primi
// passi» (lib/firstSteps.ts, #159). Plain functions, tested in apps/web/test.

export interface OnboardingState {
  /** An AI model is installed and chosen */
  model: boolean;
  /** The profile uses the AI on the internet: it needs no model here */
  cloudAi?: boolean;
  /**
   * Ollama is the AI server and doesn't answer: 'install' when it never answered here (not installed yet, as far as
   * Job Radar can tell), 'open' when it did (installed, now closed)
   */
  ollamaOff?: 'install' | 'open';
  /** At least one job source is on */
  source: boolean;
  /** The profile has a CV */
  cv: boolean;
  /** The profile has a home address */
  home: boolean;
  telegram: {
    /** A bot token is set */
    token: boolean;
    /** The channel in Impostazioni is set (with the bot) */
    configured: boolean;
    /** The profile has its own channel */
    ownChat: boolean;
    /** The profile sends its new jobs to Telegram */
    on: boolean;
  };
}

export type StepId = 'cv' | 'model' | 'source' | 'home' | 'telegram';

/**
 * The one order of the setup (#159), for the box above the jobs and for «Primi passi»: the person's own CV first,
 * then what Job Radar needs to work, then the optional steps
 */
export const SETUP_ORDER: readonly StepId[] = ['cv', 'model', 'source', 'home', 'telegram'];

export interface Step {
  id: StepId;
  done: boolean;
  optional: boolean;
  text: string;
  hint: string;
  /** Where it is done */
  tab: SectionTab;
  section: SectionId;
  /** «Primi passi» has a screen for it, so the box opens the guide there (else the section above) */
  guide: boolean;
}

/**
 * Telegram counts only once the profile really receives the jobs there: a bot, a chat (the profile's private chat
 * with the bot, or a channel), alerts on. Without a bot: Impostazioni; then the private chat's link in Profilo.
 */
function telegramStep(t: OnboardingState['telegram']): Pick<Step, 'done' | 'hint' | 'tab' | 'section' | 'guide'> {
  if (!t.token) {
    return {
      done: false, tab: 'settings', section: 'telegram', guide: true,
      hint: 'Impostazioni → Telegram: crea il bot (una volta sola), poi collega Telegram dal Profilo.',
    };
  }
  if (!t.configured && !t.ownChat) {
    return {
      done: false, tab: 'profile', section: 'avvisi', guide: true,
      hint: 'Profilo → Avvisi e promemoria: «Collega Telegram», poi premi «Avvia» nella chat con il bot.',
    };
  }
  // Linked, the alerts turned off: the switch is in Profilo, the guide has nothing for it
  return {
    done: t.on, tab: 'profile', section: 'avvisi', guide: false,
    hint: 'Profilo → Avvisi e promemoria: Telegram è pronto, accendi «Invia i nuovi annunci adatti su Telegram».',
  };
}

/** The AI step: a model to download, or Ollama to install or open first; none needed with the AI on the internet */
function modelStep(s: OnboardingState): Pick<Step, 'done' | 'text' | 'hint'> {
  if (s.model || s.cloudAi) return { done: true, text: 'Scarica il modello AI', hint: '' };
  if (s.ollamaOff === 'install') {
    return {
      done: false, text: 'Installa e apri Ollama',
      hint: "Impostazioni → Modello AI: i passi per questo computer. Ollama fa girare l'AI qui, gratis.",
    };
  }
  if (s.ollamaOff === 'open') {
    return { done: false, text: 'Apri Ollama', hint: 'Ollama non risponde: forse è chiuso. Impostazioni → Modello AI dice come aprirlo.' };
  }
  return {
    done: false, text: 'Scarica il modello AI',
    hint: 'Impostazioni → Modello AI. Serve a dare un punteggio agli annunci; resta su questo computer.',
  };
}

/**
 * The steps, in order. A member of the household (AUTH_MODE=household) gets only the ones done in their own Profilo:
 * the AI model, the sources and the Telegram bot are set in Impostazioni by whoever manages Job Radar.
 */
export function onboardingSteps(s: OnboardingState, manage = true): Step[] {
  const steps: Record<StepId, Step> = {
    cv: {
      id: 'cv', done: s.cv, optional: false, tab: 'profile', section: 'curriculum', guide: true, text: 'Carica il CV',
      hint: "Profilo → Curriculum. L'AI lo legge per capire quanto ogni annuncio è adatto.",
    },
    model: { id: 'model', optional: false, tab: 'settings', section: 'modello', guide: true, ...modelStep(s) },
    source: {
      id: 'source', done: s.source, optional: false, tab: 'settings', section: 'fonti', guide: false,
      text: 'Attiva almeno una fonte di annunci',
      hint: 'Impostazioni → Fonti: freehire non chiede nessuna chiave.',
    },
    home: {
      id: 'home', done: s.home, optional: true, tab: 'profile', section: 'dove', guide: true, text: "Scrivi l'indirizzo di casa",
      hint: 'Profilo → Dove. Per la distanza da casa di ogni annuncio.',
    },
    telegram: { id: 'telegram', optional: true, text: 'Ricevi gli annunci su Telegram', ...telegramStep(s.telegram) },
  };
  const all = SETUP_ORDER.map((id) => steps[id]);
  return manage ? all : all.filter((step) => step.tab !== 'settings');
}

export interface OnboardingView {
  /** «Per iniziare» while a required step is open, then «Per completare» */
  required: boolean;
  title: string;
  /** «2 di 5 fatti»: every step counts, the optional ones too */
  progress: string;
  /** The first step still open, in order: the box's one strong button */
  next: Step;
  /** All the steps while a required one is open, then only the optional ones still open */
  steps: Step[];
  /** «Nascondi» is offered (only for the optional steps) */
  canHide: boolean;
}

/** What the box shows, or null when there is nothing left to do (or the optional steps were hidden) */
export function onboardingView(steps: Step[], hidden: boolean): OnboardingView | null {
  const next = steps.find((s) => !s.done);
  if (!next) return null;
  const progress = `${steps.filter((s) => s.done).length} di ${steps.length} fatti`;
  if (steps.some((s) => !s.optional && !s.done)) return { required: true, title: 'Per iniziare', progress, next, steps, canHide: false };
  if (hidden) return null;
  return { required: false, title: 'Per completare', progress, next, steps: steps.filter((s) => s.optional && !s.done), canHide: true };
}
