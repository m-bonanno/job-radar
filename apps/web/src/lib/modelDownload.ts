import type { ModelChoice, ModelsState } from '../api.ts';
import { plural } from './format.ts';

/** How far a download was at a moment (Impostazioni → Modello AI asks every 2 seconds) */
export interface DownloadSample {
  received: number;
  at: number;
}

/**
 * Bytes a second from two readings, smoothed with the speed before so the estimate doesn't jump at every reading;
 * the speed before when nothing can be measured (same moment, or a download that started again)
 */
export function nextSpeed(before: number | null, a: DownloadSample, b: DownloadSample): number | null {
  const seconds = (b.at - a.at) / 1000;
  if (seconds <= 0 || b.received < a.received) return before;
  const now = (b.received - a.received) / seconds;
  return before === null ? now : before * 0.7 + now * 0.3;
}

/** «circa 4 min» left at this speed: '' while unknown, or so slow it would only worry */
export function timeLeftText(received: number, total: number, speed: number | null): string {
  if (!speed || speed <= 0 || total <= received) return '';
  const minutes = Math.ceil((total - received) / speed / 60);
  if (minutes > 600) return '';
  if (minutes <= 1) return 'meno di un minuto';
  if (minutes < 60) return `circa ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round((minutes % 60) / 10) * 10;
  return m === 0 || m === 60 ? `circa ${m === 60 ? h + 1 : h} h` : `circa ${h} h ${m} min`;
}

/** Over three minutes a posting the AI is slow: Modello AI says what can be done about it (#370) */
export const isSlow = (msPerPosting: number | null): msPerPosting is number => msPerPosting !== null && msPerPosting > 180_000;

/** «8 secondi», «4 minuti» */
export const speedText = (ms: number): string =>
  (ms < 90_000 ? plural(Math.max(1, Math.round(ms / 1000)), 'secondo', 'secondi') : `${Math.round(ms / 60_000)} minuti`);

/** The smallest model offered, when it is smaller than the one in use: the first thing to try when that is slow */
export function lighterModel(models: readonly ModelChoice[], current: string | null): ModelChoice | undefined {
  const now = models.find((m) => m.id === current);
  const [lightest] = models.filter((m) => !m.custom).toSorted((a, b) => a.sizeGb - b.sizeGb);
  return now && lightest && lightest.sizeGb < now.sizeGb ? lightest : undefined;
}

/** Said once a download is over: the model ready and used, ready to choose, or the comparing model at work */
export function downloadDone(before: ModelsState, now: ModelsState): string | null {
  const id = before.download && !before.download.error ? before.download.id : null;
  if (!id || now.download?.id === id) return null;
  const ai = now.models.find((m) => m.id === id);
  if (ai?.installed) {
    return now.current === id
      ? `${ai.label} è pronto: l'AI inizia a valutare gli annunci.`
      : `${ai.label} è scaricato: premi «Usa questo» per usarlo.`;
  }
  if (now.comparer?.id === id && now.comparer.installed) {
    return `${now.comparer.label} è pronto: da ora confronta gli annunci nuovi con quelli votati.`;
  }
  return null;
}

/**
 * A model's label as two parts: the plain name, and the model's own name, shown muted (people choose by the first):
 * «Equilibrato (Qwen3.5 9B)» → «Equilibrato» + «Qwen3.5 9B»
 */
export function modelName(label: string): { name: string; detail: string | null } {
  const m = /^(.+?)\s*\((.+)\)$/.exec(label);
  return m ? { name: m[1]!, detail: m[2]! } : { name: label, detail: null };
}

/**
 * Nothing downloaded yet: the recommended model comes first, with the strong button, and the others wait under
 * «Altri modelli» (#159). Undefined once a model is there (every model is listed then)
 */
export function firstModel(models: readonly ModelChoice[]): ModelChoice | undefined {
  if (models.some((m) => m.installed)) return undefined;
  return models.find((m) => m.recommended) ?? models[0];
}
