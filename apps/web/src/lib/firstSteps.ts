import type { Profile } from '../api.ts';
import { cvWhere, HOME_HINT, type CloudChoice } from './privacyHints.ts';

// «Primi passi» (#113): right after a profile is created, a short guide through what Job Radar needs, one thing a
// screen: the CV, the AI (for whoever manages Job Radar), the home address, Telegram, then what is left. Every step
// can be skipped; «Per iniziare» above the jobs keeps the list and opens the guide again. Plain functions, tested in
// apps/web/test.

export type FirstStepId = 'cv' | 'ai' | 'home' | 'telegram' | 'done';

export interface FirstStep {
  id: FirstStepId;
  title: string;
  /** Why it is needed, in a sentence or two */
  intro: string;
}

const STEPS: Record<FirstStepId, Omit<FirstStep, 'id'>> = {
  cv: {
    title: 'Il curriculum',
    intro: "L'AI legge il CV per capire quanto ogni annuncio è adatto. Caricalo in PDF (se è in Word: File → Salva con "
      + 'nome → PDF).',
  },
  ai: {
    title: "L'AI che valuta gli annunci",
    intro: 'Si scarica una volta, poi gira su questo computer, gratis: il CV non esce da qui. Il modello si sceglie in '
      + 'base alla scheda video.',
  },
  home: {
    title: 'Casa',
    intro: `Per sapere quanto è lontano ogni annuncio. ${HOME_HINT}`,
  },
  telegram: {
    title: 'Gli annunci sul telefono',
    intro: 'Job Radar può mandare i migliori annunci nuovi su Telegram, in una chat privata con il suo bot.',
  },
  done: {
    title: 'Fatto',
    intro: "Job Radar cerca gli annunci da solo, più volte al giorno, e li trovi in Annunci, valutati dall'AI appena è "
      + 'pronta. Tutto il resto (zone, orari, parole da escludere) si cambia quando vuoi nella scheda Profilo.',
  },
};

/**
 * The steps, in order: the AI only for whoever manages Job Radar (a member's AI is set up for them), and not for a
 * profile that uses Claude on the internet (nothing to download for it). The CV step says where the CV goes (#168)
 */
export function firstSteps(manage: boolean, cloud?: CloudChoice): FirstStep[] {
  const ids: FirstStepId[] = manage && cloud !== true ? ['cv', 'ai', 'home', 'telegram', 'done'] : ['cv', 'home', 'telegram', 'done'];
  return ids.map((id) => {
    const step = { id, ...STEPS[id] };
    return id === 'cv' ? { ...step, intro: [step.intro, cvWhere(cloud)].filter(Boolean).join(' ') } : step;
  });
}

/** «Passo 2 di 4»: the last screen, «Fatto», isn't counted */
export function stepLabel(index: number, steps: FirstStep[]): string {
  const counted = steps.filter((s) => s.id !== 'done').length;
  return index < counted ? `Passo ${index + 1} di ${counted}` : 'Fatto';
}

/** Whether the home address was found, as Profilo and the guide say it (null: no address saved) */
export function homeText(home: Profile['home'], warning?: string): { ok: boolean; text: string } | null {
  if (!home?.address) return null;
  if (home.lat !== undefined) {
    return { ok: true, text: home.pinned ? 'Punto di casa messo da te' : home.found ? `Trovato: ${home.found}` : 'Posizione trovata' };
  }
  return { ok: false, text: warning ?? 'Indirizzo non trovato: controlla via e numero civico' };
}

/**
 * The Telegram step: linked (the profile's private chat with the bot), the link to make, or the bot to set up first
 * (whoever manages Job Radar does it in Impostazioni; a member asks them)
 */
export type TelegramStep = 'linked' | 'link' | 'bot' | 'ask';

export function telegramStep(t: { token: boolean; privateChat: boolean; manage: boolean }): TelegramStep {
  if (t.privateChat) return 'linked';
  if (t.token) return 'link';
  return t.manage ? 'bot' : 'ask';
}
