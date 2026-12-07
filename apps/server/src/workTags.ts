import type { JobFacts, WorkMode } from '../../../shared/types.ts';
import { DEFAULT_VAGUE_PLACES, REMOTE, remoteAbroad } from './filters.ts';
import { normalize } from './text.ts';

// The fixed tags of a card (#212): how the job is done, whether the employer is in Italy or abroad, and the language
// the posting is written in. Worked out from what is already known (the posting's facts, the location, the text),
// with no AI call.

/** Whole-word match inside normalized text */
const mentions = (text: string, word: string) => ` ${text} `.includes(` ${word} `);

/** Said by the source: the location starts «Da remoto» (or says remote in other words) */
const remoteBySource = (location: string | null): boolean => REMOTE.test(normalize(location ?? ''));

/**
 * How the job is done: «Ibrido» when the posting says so (a hybrid job is often listed as remote), else remote when
 * the source says so, else what the posting says; null when nobody says. A source that lists the job as remote wins
 * over a posting the AI read as on site: «sede di Vicenza» often names the company's office, not where one works.
 */
export function workModeOf(facts: Pick<JobFacts, 'workMode'> | null, location: string | null): WorkMode | null {
  const stated = facts?.workMode ?? null;
  if (stated === 'ibrido') return 'ibrido';
  if (remoteBySource(location)) return 'remoto';
  return stated;
}

/** Areas a remote posting may name instead of a country, normalized */
const AREAS: [string[], string][] = [
  [['europe', 'europa', 'european union', 'unione europea', 'emea', 'eu'], 'Europa'],
  [['worldwide', 'anywhere', 'global', 'ovunque', 'tutto il mondo', 'world'], 'Tutto il mondo'],
];

/**
 * Where the employer is, for the card's tag: a foreign country named in the location («Spagna»), anywhere; for a
 * remote job also «Italia» when the location names Italy or one of its regions, or the area it is open to
 * («Europa», «Tutto il mondo»). Null when the location doesn't say: an Italian town needs no tag.
 */
export function countryOf(location: string | null, mode: WorkMode | null): string | null {
  if (!location) return null;
  const abroad = remoteAbroad(location, { remoteArea: 'it' });
  if (abroad) return abroad;
  if (mode !== 'remoto') return null;
  const loc = normalize(location);
  if (DEFAULT_VAGUE_PLACES.some((p) => mentions(loc, normalize(p)))) return 'Italia';
  return AREAS.find(([names]) => names.some((n) => mentions(loc, n)))?.[1] ?? null;
}

// The language a posting is written in: its own module, so the rule filters (filters.ts) can use it too (#260)
export { postingLanguage } from './postingLanguage.ts';
