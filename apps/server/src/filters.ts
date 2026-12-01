import { normalize } from './db.ts';
import type { Profile } from './types.ts';

const REMOTE = /\b(remote|da remoto|smart working|telelavoro|full remote)\b/;

interface FilterInput {
  title: string;
  company?: string | null;
  location?: string | null;
  description?: string | null;
}

/** Whole-word match of an (already normalized) place inside normalized text */
const mentions = (text: string, place: string) => place !== '' && ` ${text} `.includes(` ${place} `);

/**
 * Cheap rule checks run before the LLM. Returns a short Italian reason
 * (shown in the UI) when the job is rejected, or null when it passes.
 *
 * Area rules, in order:
 * 1. the job's location names an excluded place → rejected
 * 2. the location names an accepted place (or is remote) → OK, unless it is only a
 *    generic town (e.g. "Perugia") and the description places the job in an excluded area
 * 3. vague locations ("Umbria", "Italia") → left to the LLM
 * 4. anything else → out of area
 */
export function filterJob(job: FilterInput, profile: Profile): string | null {
  const text = normalize([job.title, job.company, job.description].filter(Boolean).join(' '));
  for (const keyword of profile.exclude.keywords) {
    const k = normalize(keyword);
    if (k && text.includes(k)) return `Escluso: contiene "${keyword}"`;
  }

  if (!job.location) return null;
  const loc = normalize(job.location);
  const blocked = (profile.location.blockedPlaces ?? []).filter((p) => normalize(p));
  const allowed = profile.location.allowedPlaces.filter((p) => normalize(p));

  const blockedHere = blocked.find((p) => mentions(loc, normalize(p)));
  if (blockedHere) return `Zona esclusa: ${blockedHere}`;

  const allowedHere = allowed.filter((p) => mentions(loc, normalize(p)));
  const remote = profile.location.allowRemote && (REMOTE.test(loc) || REMOTE.test(normalize(job.title)));
  if (allowedHere.length || remote) {
    // "Perugia" alone says nothing about the district: look for an excluded one in the text
    const desc = normalize(job.description ?? '');
    const blockedInText = blocked.find((p) => mentions(desc, normalize(p)));
    const onlyTown = allowedHere.every((p) => normalize(p) === normalize(profile.location.searchWhere));
    if (blockedInText && onlyTown) return `Sede in zona esclusa: ${blockedInText}`;
    return null;
  }

  if (/^(umbria|italia|italy)( italia| italy)?$/.test(loc)) return null;
  return `Fuori zona: ${job.location}`;
}
