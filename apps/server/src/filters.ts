import { normalize } from './db.ts';
import type { Profile } from './types.ts';

const REMOTE = /\b(remote|da remoto|smart working|telelavoro|full remote)\b/;

interface FilterInput {
  title: string;
  company?: string | null;
  location?: string | null;
  description?: string | null;
}

/**
 * Cheap rule checks run before the LLM. Returns a short Italian reason
 * (shown in the UI) when the job is rejected, or null when it passes.
 */
export function filterJob(job: FilterInput, profile: Profile): string | null {
  const text = normalize([job.title, job.company, job.description].filter(Boolean).join(' '));
  for (const keyword of profile.exclude.keywords) {
    const k = normalize(keyword);
    if (k && text.includes(k)) return `Escluso: contiene "${keyword}"`;
  }

  if (job.location) {
    const loc = normalize(job.location);
    const inArea = profile.location.allowedPlaces.some((p) => loc.includes(normalize(p)));
    const remote = profile.location.allowRemote && (REMOTE.test(loc) || REMOTE.test(normalize(job.title)));
    // "Umbria" / "Italia" alone are too vague to reject: the LLM decides
    const vague = /^(umbria|italia|italy)( italia| italy)?$/.test(loc);
    if (!inArea && !remote && !vague) return `Fuori zona: ${job.location}`;
  }

  return null;
}
