import { normalize } from './text.ts';
import type { Profile } from './types.ts';

export const REMOTE = /\b(remote|da remoto|smart working|telelavoro|full remote)\b/;

interface FilterInput {
  title: string;
  company?: string | null;
  location?: string | null;
  description?: string | null;
}

/** Whole-word match of an (already normalized) place inside normalized text */
const mentions = (text: string, place: string) => place !== '' && ` ${text} `.includes(` ${place} `);

/**
 * Excluded keyword: whole words or a phrase ("porta a porta"); a trailing * matches any
 * ending ("provvigion*" matches "provvigione", "provvigioni").
 */
function hasKeyword(text: string, keyword: string): boolean {
  const prefix = keyword.trim().endsWith('*');
  const k = normalize(keyword);
  if (!k) return false;
  return prefix ? ` ${text}`.includes(` ${k}`) : mentions(text, k);
}

/** Locations too vague to judge (a whole region, "Italia"): left to the LLM. Compared after normalize() */
export const DEFAULT_VAGUE_PLACES = [
  'italia', 'italy', 'abruzzo', 'basilicata', 'calabria', 'campania', 'emilia romagna',
  'friuli venezia giulia', 'lazio', 'liguria', 'lombardia', 'marche', 'molise', 'piemonte',
  'puglia', 'sardegna', 'sicilia', 'toscana', 'trentino alto adige', 'umbria',
  "valle d'aosta", 'veneto',
];

/**
 * Cheap rule checks run before the LLM. Returns a short Italian reason
 * (shown in the UI) when the job is rejected, or null when it passes.
 *
 * Area rules, in order:
 * 1. the job's location names an excluded place → rejected
 * 2. the location names an accepted place (or is remote) → OK, unless it is only a
 *    generic town (e.g. "Perugia") and the description places the job in an excluded area
 * 3. vague locations (profile.location.vaguePlaces, default the regions and "Italia") → left to the LLM
 * 4. anything else → out of area
 */
export function filterJob(job: FilterInput, profile: Profile): string | null {
  const text = normalize([job.title, job.company, job.description].filter(Boolean).join(' '));
  for (const keyword of profile.exclude.keywords) {
    if (hasKeyword(text, keyword)) return `Escluso: contiene "${keyword.replace(/\*$/, '')}"`;
  }

  if (!job.location) return null;
  const loc = normalize(job.location);
  const blocked = (profile.location.blockedPlaces ?? []).filter((p) => normalize(p));
  const allowed = profile.location.allowedPlaces.filter((p) => normalize(p));

  const blockedHere = blocked.find((p) => mentions(loc, normalize(p)));
  if (blockedHere) return `Zona esclusa: ${blockedHere}`;

  const isRemote = REMOTE.test(loc) || REMOTE.test(normalize(job.title));
  if (profile.travel?.remoteOnly) return isRemote ? null : `Non da remoto: ${job.location}`;
  const allowedHere = allowed.filter((p) => mentions(loc, normalize(p)));
  const remote = profile.location.allowRemote && isRemote;
  if (allowedHere.length || remote) {
    // "Perugia" alone says nothing about the district: look for an excluded one in the text
    const desc = normalize(job.description ?? '');
    const blockedInText = blocked.find((p) => mentions(desc, normalize(p)));
    // (not for a job that passed only because it is remote)
    const onlyTown = allowedHere.length > 0
      && allowedHere.every((p) => normalize(p) === normalize(profile.location.searchWhere));
    if (blockedInText && onlyTown) return `Sede in zona esclusa: ${blockedInText}`;
    return null;
  }

  // Nothing left once the vague names are removed ("Umbria, Italia")
  let rest = ` ${loc} `;
  for (const place of profile.location.vaguePlaces ?? DEFAULT_VAGUE_PLACES) {
    const v = normalize(place);
    if (v) rest = rest.split(` ${v} `).join(' ');
  }
  if (rest.trim() === '') return null;
  return `Fuori zona: ${job.location}`;
}
