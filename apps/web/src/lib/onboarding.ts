import type { SectionId, SectionTab } from './sections.ts';

// What a new install still needs, «Primi passi»: the box above the jobs and the guide after a new profile
// (lib/firstSteps.ts, #113, #159) go through the same steps, in the same order, and count them alike. The box shows
// every step while a required one is open, then only the optional ones left and how many they are, which can be hidden.
// Plain functions, tested in apps/web/test.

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
  /** The profile has a CV, uploaded or written in «Il tuo CV» */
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
 * The one order of the setup (#159), for the box above the jobs and for the guide: the person's own CV first, then
 * what Job Radar needs to work, then the optional steps
 */
export const SETUP_ORDER: readonly StepId[] = ['cv', 'model', 'source', 'home', 'telegram'];

/**
 * The steps a person goes through, the same in the box and in the guide: the AI and the sources only for whoever
 * manages Job Radar (a member's are set up for them), and no AI to install for a profile that uses the AI on the
 * internet
 */
export function setupStepIds(manage: boolean, cloudAi: boolean): StepId[] {
  return SETUP_ORDER.filter((id) => (id !== 'model' || (manage && !cloudAi)) && (id !== 'source' || manage));
}

export interface Step {
  id: StepId;
  done: boolean;
  optional: boolean;
  text: string;
  /** Why it is needed, then where it is done: where a row is too short for both, «…» takes the place */
  hint: string;
  /** Where it is done */
  tab: SectionTab;
  section: SectionId;
  /** The guide can do it on its screen, so the box opens the guide there (else the section above) */
  guide: boolean;
}

/**
 * Telegram counts only once the profile really receives the jobs there: a bot, a chat (the profile's private chat
 * with the bot, or a channel), alerts on. Without a bot: Impostazioni (a member asks whoever manages Job Radar); then
 * the private chat's link in Profilo.
 */
function telegramStep(t: OnboardingState['telegram'], manage: boolean): Pick<Step, 'done' | 'hint' | 'tab' | 'section' | 'guide'> {
  if (!t.token) {
    return manage
      ? {
        done: false, tab: 'settings', section: 'telegram', guide: true,
        hint: 'I migliori ti arrivano sul telefono. Prima crea il bot, una volta sola, in Impostazioni → Telegram, poi collega la chat in Profilo → Avvisi.',
      }
      : {
        done: false, tab: 'profile', section: 'avvisi', guide: true,
        hint: "Il bot di Telegram lo crea chi gestisce Job Radar: quando c'è, lo colleghi da Profilo → Avvisi.",
      };
  }
  if (!t.configured && !t.ownChat) {
    return {
      done: false, tab: 'profile', section: 'avvisi', guide: true,
      hint: 'I migliori ti arrivano sul telefono. La chat con il bot si collega in Profilo → Avvisi.',
    };
  }
  // Linked, the alerts turned off: the switch is in Profilo, the guide has nothing for it
  return {
    done: t.on, tab: 'profile', section: 'avvisi', guide: false,
    hint: 'Telegram è pronto: manca solo «Invia i nuovi annunci adatti su Telegram», da accendere in Profilo → Avvisi.',
  };
}

/**
 * The AI step: Ollama to install or open first, or a model to download. One verb with the status icon's
 * «AI da installare»: installing the AI, whatever it takes on this computer
 */
function modelStep(s: OnboardingState): Pick<Step, 'done' | 'text' | 'hint'> {
  if (s.model) return { done: true, text: "Installa l'AI", hint: '' };
  if (s.ollamaOff === 'install') {
    return {
      done: false, text: "Installa l'AI",
      hint: 'Dà un punteggio agli annunci, gratis, su questo computer. Prima serve Ollama, il programma che la fa girare: i passi sono in Impostazioni → Modello AI.',
    };
  }
  if (s.ollamaOff === 'open') {
    return { done: false, text: 'Apri Ollama', hint: 'Ollama non risponde: forse è chiuso. I passi per aprirlo sono in Impostazioni → Modello AI.' };
  }
  return {
    done: false, text: "Installa l'AI",
    hint: 'Dà un punteggio agli annunci e resta su questo computer. Il modello si scarica in Impostazioni → Modello AI.',
  };
}

/**
 * The steps, in order (setupStepIds). A member of the household (AUTH_MODE=household) gets only the ones of their own
 * Profilo: the AI and the sources are set in Impostazioni by whoever manages Job Radar.
 */
export function onboardingSteps(s: OnboardingState, manage = true): Step[] {
  const steps: Record<StepId, Step> = {
    cv: {
      id: 'cv', done: s.cv, optional: false, tab: 'profile', section: 'curriculum', guide: true, text: 'Carica il CV',
      hint: "L'AI lo legge per capire quanto ogni annuncio è adatto. Se non ne hai uno, scrivilo in «Il tuo CV». È in Profilo → Chi sei.",
    },
    model: { id: 'model', optional: false, tab: 'settings', section: 'modello', guide: true, ...modelStep(s) },
    source: {
      id: 'source', done: s.source, optional: false, tab: 'settings', section: 'fonti', guide: true,
      text: 'Accendi una fonte',
      hint: 'Per trovare annunci ne basta una, e freehire non chiede chiavi. Sono in Impostazioni → Fonti degli annunci.',
    },
    home: {
      id: 'home', done: s.home, optional: true, tab: 'profile', section: 'dove', guide: true, text: "Scrivi l'indirizzo di casa",
      hint: 'Per la distanza da casa di ogni annuncio. È in Profilo → Dove.',
    },
    telegram: { id: 'telegram', optional: true, text: 'Ricevi gli annunci su Telegram', ...telegramStep(s.telegram, manage) },
  };
  return setupStepIds(manage, Boolean(s.cloudAi)).map((id) => steps[id]);
}

/** «Primi passi», the box's and the guide's one name */
export const SETUP_TITLE = 'Primi passi';

/** «2 di 5 fatti»: every step counts, the optional ones too; the guide's last screen says the same */
export const progressText = (steps: readonly Step[]) => `${steps.filter((s) => s.done).length} di ${steps.length} fatti`;

export interface OnboardingView {
  /** A required step is open: every step shows, and the box can't be hidden */
  required: boolean;
  /** «2 di 5 fatti»; once only optional steps are open, how many: «2 facoltativi» */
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
  if (steps.some((s) => !s.optional && !s.done)) return { required: true, progress: progressText(steps), next, steps, canHide: false };
  if (hidden) return null;
  const left = steps.filter((s) => !s.done);
  return { required: false, progress: left.length === 1 ? '1 facoltativo' : `${left.length} facoltativi`, next, steps: left, canHide: true };
}

/**
 * The required steps still open: the box shows them whether hidden or not, so the status icon isn't amber for them too
 * (troubleOf in lib/nav.ts, #248)
 */
export const openRequired = (steps: readonly Step[] | undefined): StepId[] =>
  (steps ?? []).filter((s) => !s.optional && !s.done).map((s) => s.id);

/**
 * The guide's last screen says what is still missing, not «Fatto» (#248): the required steps still open, or that
 * Job Radar is ready (the optional ones may still be open)
 */
export function missingText(steps: readonly Step[]): string {
  const open = steps.filter((s) => !s.optional && !s.done).length;
  if (!open) return 'Tutto pronto';
  return open === 1 ? 'Manca ancora un passo' : `Mancano ancora ${open} passi`;
}

// «Nascondi» on the optional steps, per profile, in this browser only
const hiddenKey = (profileId: string) => `job-radar:onboarding-hidden:${profileId}`;

/** Whether the optional steps were hidden for this profile (false when the browser keeps nothing) */
export function stepsHidden(profileId: string): boolean {
  try {
    return localStorage.getItem(hiddenKey(profileId)) === '1';
  } catch {
    return false;
  }
}

/** Hides the optional steps for this profile, or shows them again («Mostra di nuovo i primi passi») */
export function hideSteps(profileId: string, hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(hiddenKey(profileId), '1');
    else localStorage.removeItem(hiddenKey(profileId));
  } catch {
    // storage blocked: as chosen until the page is reloaded
  }
}
