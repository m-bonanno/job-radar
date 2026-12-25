// Profilo's index: its parts («tab» in the code), which cards each holds, how each is going, and its address
// ("#profilo/dove"), so a reload, a bookmark or a link opens it. No DOM here: tested in Node (apps/web/test).

import { PROVIDER } from '../../../../shared/cloudAi.ts';
import type { Profile } from '../../../../shared/types.ts';
import { plural } from './format.ts';
import type { SubjectEntry } from './managePage.ts';
import type { CloudChoice } from './privacyHints.ts';
import type { ProfileSectionId, SectionId } from './sections.ts';

export type ProfileTab = 'cerca' | 'escludi' | 'dove' | 'chi-sei' | 'avvisi' | 'ai';

/** Each card of the profile is a section of the page, with this id (go('profile', part) opens the part holding it) */
export type ProfilePart = ProfileSectionId;

export interface ProfileTabEntry {
  id: ProfileTab;
  label: string;
  /** Its cards, in the page's order */
  parts: readonly ProfilePart[];
}

/**
 * In the order a job seeker needs them: what is searched (changed most often) and what is left out, where (the home, the
 * zones of work around the search town, how one gets there), who they are (the CV first, the one thing that can be
 * missing; the one made here, the longest and optional, last, with deleting the profile folded under it), the alerts
 * (once), then the AI: what it learned from the ratings, which AI scores and scoring again
 */
export const PROFILE_TABS: readonly ProfileTabEntry[] = [
  { id: 'cerca', label: 'Cosa cerchi', parts: ['cerca'] },
  { id: 'escludi', label: 'Parole da escludere', parts: ['escludi'] },
  { id: 'dove', label: 'Dove', parts: ['dove', 'zone', 'spostamenti'] },
  { id: 'chi-sei', label: 'Chi sei', parts: ['curriculum', 'foto', 'persona', 'cosa-hai', 'il-tuo-cv', 'elimina'] },
  { id: 'avvisi', label: 'Avvisi', parts: ['avvisi'] },
  { id: 'ai', label: 'AI e voti', parts: ['gusti', 'avanzate'] },
];

/** Beside the index where there is room for both; on a phone the index comes first */
export const FIRST_PROFILE_TAB: ProfileTab = 'cerca';

/** The part of Profilo holding a card; none for a section of another page */
export function profileTabOf(section: SectionId): ProfileTab | undefined {
  return PROFILE_TABS.find((t) => (t.parts as readonly SectionId[]).includes(section))?.id;
}

/** The address of a part of Profilo; without one, the index's */
export const profileHash = (tab?: ProfileTab): string => (tab ? `#profilo/${tab}` : '#profilo');

/** The part of Profilo in an address ("#profilo/dove"); none for another page or for the index */
export function profileTabFromHash(hash: string): ProfileTab | undefined {
  const [page, tab] = hash.split('/');
  if (page !== '#profilo') return undefined;
  return PROFILE_TABS.find((t) => t.id === tab)?.id;
}

/**
 * The profile's fields each part edits and «Salva» saves (the CVs save on their own, like how often the AI learns from
 * the ratings: no field of «AI e voti» waits for «Salva»)
 */
const TAB_FIELDS: Record<ProfileTab, readonly (keyof Profile)[]> = {
  cerca: ['tracks', 'shiftsOk', 'minNetMonthly', 'notes'],
  escludi: ['exclude'],
  dove: ['home', 'location', 'travel', 'commute'],
  'chi-sei': ['name', 'birthYear', 'naspi', 'has'],
  avvisi: ['notify'],
  ai: [],
};

/**
 * The parts holding edits not saved yet, in the index's order: the profile's fields, and the cards that save on their
 * own (`own`: the CV made here, «Correggi» in what the AI learned, each with its own entry in lib/dirty.ts) that have some
 */
export function editedTabs(draft: Profile, saved: Profile, own: readonly ProfilePart[] = []): ProfileTab[] {
  const same = (key: keyof Profile) => JSON.stringify(draft[key]) === JSON.stringify(saved[key]);
  return PROFILE_TABS
    .filter((t) => TAB_FIELDS[t.id].some((key) => !same(key)) || own.some((part) => t.parts.includes(part)))
    .map((t) => t.id);
}

/**
 * The index: each part with how it is going, from what is saved. Red what fails, amber what is missing or not saved yet,
 * only told what is optional or a choice, as in Impostazioni (lib/managePage.ts). No line where the server hasn't
 * answered: `cloud` and `telegram` undefined
 */
export function profileIndex(saved: Profile, { edited, cloud, noAi, telegram }: {
  /** The parts with edits not saved yet (editedTabs) */
  edited: readonly ProfileTab[];
  cloud: CloudChoice;
  /** No AI at all scores its postings (#225) */
  noAi: boolean;
  /** Telegram can bring its alerts: a bot, and a chat for this profile */
  telegram: boolean | undefined;
}): (ProfileTabEntry & Pick<SubjectEntry, 'line'>)[] {
  const { exclude, home, location, notify, cvFiles } = saved;
  const searches = saved.tracks.reduce((n, t) => n + t.queries.length, 0);
  const words = exclude.keywords.length + (exclude.titleMustHave?.length ?? 0) + (exclude.titleWords?.length ?? 0);
  const languages = exclude.languages?.length ?? 0;
  const line: Record<ProfileTab, SubjectEntry['line']> = {
    cerca: searches ? { tone: 'good', text: plural(searches, 'ricerca', 'ricerche') } : { tone: 'mid', text: 'Nessuna ricerca' },
    escludi: {
      tone: '',
      text: [words && plural(words, 'parola', 'parole'), languages && plural(languages, 'lingua', 'lingue')].filter(Boolean).join(', ') || 'Nessuna parola',
    },
    dove: home?.address && home.lat === undefined ? { tone: 'bad', text: 'Indirizzo di casa non trovato' }
      : saved.travel?.remoteOnly ? { tone: 'good', text: 'Solo da remoto' }
        : home?.address ? { tone: 'good', text: `${location.searchWhere}, entro ${location.radiusKm} km` } : { tone: '', text: "Manca l'indirizzo di casa" },
    'chi-sei': cvFiles.length ? { tone: 'good', text: cvFiles.length === 1 ? 'CV caricato' : `${cvFiles.length} CV caricati` } : { tone: 'mid', text: 'Nessun CV caricato' },
    avvisi: telegram === undefined ? undefined
      : !notify.telegram ? { tone: '', text: 'Spenti' }
        : telegram ? { tone: 'good', text: 'Su Telegram' } : { tone: 'mid', text: 'Telegram non collegato' },
    ai: noAi ? { tone: 'mid', text: "Manca l'AI" }
      : cloud === undefined ? undefined : { tone: '', text: cloud ? `${PROVIDER[cloud].ai}, su internet` : "L'AI di questo computer" },
  };
  return PROFILE_TABS.map((t) => ({ ...t, line: edited.includes(t.id) ? { tone: 'mid', text: 'Modifiche non salvate' } : line[t.id] }));
}

/**
 * The part Profilo opens on after the profile changed (a new one, one deleted, another picked): the index again, like the
 * lists of Annunci that start again from «Da vedere». The first profile loaded keeps the part in the address
 */
export function profileTabAfter(before: string | undefined, now: string | undefined, tab: ProfileTab | undefined): ProfileTab | undefined {
  return before !== undefined && before !== now ? undefined : tab;
}
