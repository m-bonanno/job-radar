import type { DesktopApp, Profile } from '../api.ts';
import { SETUP_ORDER, setupStepIds, type StepId } from './onboarding.ts';
import { cvWhere, HOME_HINT, type CloudChoice } from './privacyHints.ts';

// «Primi passi» (#113): right after a profile is created, a short guide through what Job Radar needs, one thing a
// screen: the CV, the AI and the sources (for whoever manages Job Radar), the home address, Telegram, then what is
// still missing. Every step can be skipped («Salta per ora»); the box above the jobs has the same steps in the same
// order (lib/onboarding.ts), counts them alike and opens the guide at the next one. Plain functions, tested in
// apps/web/test.

/** The steps, each with a screen, and the last screen */
export type FirstStepId = StepId | 'done';

export interface FirstStep {
  id: FirstStepId;
  title: string;
  /** Why it is needed, in a sentence or two */
  intro: string;
}

const STEPS: Record<FirstStepId, Omit<FirstStep, 'id'> & { short: string }> = {
  cv: {
    short: 'il CV',
    title: 'Il curriculum',
    intro: "L'AI legge il CV per capire quanto ogni annuncio è adatto. Caricalo in PDF (se è in Word: File → Salva con "
      + 'nome → PDF).',
  },
  model: {
    short: "l'AI",
    title: "L'AI che valuta gli annunci",
    intro: 'Si installa una volta, poi gira su questo computer, gratis: il CV non esce da qui.',
  },
  source: {
    short: 'le fonti',
    title: 'Dove cercare gli annunci',
    intro: 'Job Radar cerca gli annunci da solo, più volte al giorno, sui siti accesi in Impostazioni → Fonti degli annunci. '
      + 'freehire non chiede nessuna chiave.',
  },
  home: {
    short: 'la casa',
    title: 'Casa',
    intro: `Per sapere quanto è lontano ogni annuncio. ${HOME_HINT}`,
  },
  telegram: {
    short: 'Telegram',
    title: 'Gli annunci sul telefono',
    intro: 'Job Radar può mandare i migliori annunci nuovi su Telegram, in una chat privata con il suo bot.',
  },
  // On screen its title says what is still missing (missingText in lib/onboarding.ts)
  done: {
    short: '',
    title: 'Tutto pronto',
    intro: "Job Radar cerca gli annunci da solo, più volte al giorno, e li trovi in «Da vedere», valutati dall'AI appena è "
      + 'pronta. Tutto il resto (zone, orari, parole da escludere) si cambia quando vuoi nella scheda Profilo.',
  },
};

/**
 * The steps, in order: the box's (setupStepIds: the AI and the sources only for whoever manages Job Radar, no AI to
 * install for a profile on the AI on the internet), then the last screen. The CV step says where the CV goes (#168)
 */
export function firstSteps(manage: boolean, cloud?: CloudChoice): FirstStep[] {
  return guided(manage, cloud).map((id) => {
    const { short, ...step } = { id, ...STEPS[id] };
    return id === 'cv' ? { ...step, intro: [step.intro, cvWhere(cloud)].filter(Boolean).join(' ') } : step;
  });
}

function guided(manage: boolean, cloud?: CloudChoice): FirstStepId[] {
  return [...setupStepIds(manage, Boolean(cloud)), 'done'];
}

/** The new profile's form says what the guide goes through: «il CV, l'AI, le fonti, la casa e Telegram» */
export function guideList(manage: boolean): string {
  const names = guided(manage).filter((id) => id !== 'done').map((id) => STEPS[id].short);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names.join('');
}

/**
 * The screen of a step: the guide is kept by the step's id (the box opens it at one), so a step that leaves the list
 * (the AI, once the profile chose Claude) goes on to the next one in the order; past the end, the last screen
 */
export function stepIndex(steps: readonly FirstStep[], id: FirstStepId): number {
  const at = steps.findIndex((s) => s.id === id);
  if (at >= 0) return at;
  const order: readonly string[] = [...SETUP_ORDER, 'done'];
  const after = steps.findIndex((s) => order.indexOf(s.id) > order.indexOf(id));
  return after >= 0 ? after : steps.length - 1;
}

/**
 * «Passo 2 di 5», counting the box's steps; on the last screen the box's own «3 di 5 fatti» (`progress`, once known),
 * else «Riepilogo»
 */
export function stepLabel(index: number, steps: FirstStep[], progress?: string): string {
  const counted = steps.filter((s) => s.id !== 'done').length;
  return index < counted ? `Passo ${index + 1} di ${counted}` : progress ?? 'Riepilogo';
}

/** The guide's way on: «Avanti» once the step is done (or not known yet), «Salta per ora» while it isn't (#248) */
export const forwardText = (done: boolean | undefined): string => (done === false ? 'Salta per ora' : 'Avanti');

/** Whether the home address was found, as Profilo and the guide say it (null: no address saved) */
export function homeText(home: Profile['home'], warning?: string): { ok: boolean; text: string } | null {
  if (!home?.address) return null;
  if (home.lat !== undefined) {
    return { ok: true, text: home.pinned ? 'Punto di casa messo da te' : home.found ? `Trovato: ${home.found}` : 'Posizione trovata' };
  }
  return { ok: false, text: warning ?? 'Indirizzo non trovato: controlla via e numero civico' };
}

/**
 * After «Salva»: the home address not placed on the map, said in the save message too, which shows on any part of
 * Profilo (the status under the address is in «Dove»). Null when it was found, or there is none
 */
export function homeSaveNote(home: Profile['home'], warning?: string): string | null {
  const found = homeText(home, warning);
  return found && !found.ok ? `Casa (in «Dove»): ${found.text}.` : null;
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

/**
 * The last screen in the desktop app's window, for whoever manages Job Radar (#163): closing the window doesn't stop
 * it, and where to stop it. Null elsewhere (`desktop` is null for a member and outside the app)
 */
export function closeNote(desktop: DesktopApp | null | undefined): string | null {
  if (!desktop) return null;
  const start = desktop.startsWithComputer ? ' e parte da solo quando accendi il computer' : '';
  return `Chiudere la finestra non spegne Job Radar: resta acceso${start}. Lo spegni da Impostazioni → «App sul computer».`;
}
