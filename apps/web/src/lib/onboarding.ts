import type { SectionId, SectionTab } from './sections.ts';

// What a new install still needs, shown above the jobs: the required steps first («Per iniziare»), then
// the optional ones still open («Per completare»), which can be hidden. Plain functions, tested with the
// server's tests.

export interface OnboardingState {
  /** An AI model is installed and chosen */
  model: boolean;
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

export type StepId = 'model' | 'source' | 'cv' | 'home' | 'telegram';

export interface Step {
  id: StepId;
  done: boolean;
  optional: boolean;
  text: string;
  hint: string;
  /** Where it is done */
  tab: SectionTab;
  section: SectionId;
}

/** Telegram counts only once the profile really receives the jobs there: a bot, a channel, alerts on */
function telegramStep(t: OnboardingState['telegram']): Pick<Step, 'done' | 'hint' | 'tab' | 'section'> {
  const channel = t.token && (t.configured || t.ownChat);
  if (!channel) {
    return {
      done: false, tab: 'settings', section: 'telegram',
      hint: 'Impostazioni → Telegram: crea il bot e scegli il canale, poi accendi gli avvisi nel Profilo.',
    };
  }
  return {
    done: t.on, tab: 'profile', section: 'avvisi',
    hint: 'Profilo → Avvisi e promemoria: il canale è pronto, accendi «Invia i nuovi annunci adatti sul canale».',
  };
}

export function onboardingSteps(s: OnboardingState): Step[] {
  return [
    {
      id: 'model', done: s.model, optional: false, tab: 'settings', section: 'modello', text: 'Scarica il modello AI',
      hint: 'Impostazioni → Modello AI. Serve a dare un punteggio agli annunci; resta su questo computer.',
    },
    {
      id: 'source', done: s.source, optional: false, tab: 'settings', section: 'fonti', text: 'Attiva almeno una fonte di annunci',
      hint: 'Impostazioni → Fonti: la chiave Jooble è gratuita.',
    },
    {
      id: 'cv', done: s.cv, optional: false, tab: 'profile', section: 'curriculum', text: 'Carica il CV',
      hint: "Profilo → Curriculum. L'AI lo legge per capire quanto ogni annuncio è adatto.",
    },
    {
      id: 'home', done: s.home, optional: true, tab: 'profile', section: 'dove', text: "Scrivi l'indirizzo di casa",
      hint: 'Profilo → Dove. Per la distanza da casa di ogni annuncio.',
    },
    { id: 'telegram', optional: true, text: 'Ricevi gli annunci su Telegram', ...telegramStep(s.telegram) },
  ];
}

export interface OnboardingView {
  /** «Per iniziare» while a required step is open, then «Per completare» */
  required: boolean;
  title: string;
  /** All the steps while a required one is open, then only the optional ones still open */
  steps: Step[];
  /** «Nascondi» is offered (only for the optional steps) */
  canHide: boolean;
}

/** What the box shows, or null when there is nothing left to do (or the optional steps were hidden) */
export function onboardingView(steps: Step[], hidden: boolean): OnboardingView | null {
  if (steps.some((s) => !s.optional && !s.done)) return { required: true, title: 'Per iniziare', steps, canHide: false };
  const open = steps.filter((s) => s.optional && !s.done);
  if (!open.length || hidden) return null;
  return { required: false, title: 'Per completare', steps: open, canHide: true };
}
