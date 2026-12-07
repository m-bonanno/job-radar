// Profilo's tabs (like the lists of Annunci): which part of the profile is in which tab, and the address of each
// ("#profilo/dove"), so a reload, a bookmark or a link opens it. No DOM here: tested in Node (apps/web/test).

import type { Profile } from '../../../../shared/types.ts';
import type { ProfileSectionId, SectionId } from './sections.ts';

export type ProfileTab = 'cerca' | 'dove' | 'chi-sei' | 'avvisi' | 'ai';

/** Each part of the profile is a section of the page, with this id (go('profile', part) opens its tab) */
export type ProfilePart = ProfileSectionId;

export interface ProfileTabEntry {
  id: ProfileTab;
  label: string;
  /** Its sections, in the page's order */
  parts: readonly ProfilePart[];
}

/**
 * In the order a job seeker needs them: what is searched (changed most often), where (the home, the zones of work
 * around the search town, how one gets there), who they are (the name, the CV and the one made here, what they have; deleting the profile folded at the
 * bottom), the alerts (once), then the AI: what it learned from the ratings, which AI scores and scoring again
 */
export const PROFILE_TABS: readonly ProfileTabEntry[] = [
  { id: 'cerca', label: 'Cosa cerchi', parts: ['cerca', 'escludi'] },
  { id: 'dove', label: 'Dove', parts: ['dove', 'zone', 'spostamenti'] },
  { id: 'chi-sei', label: 'Chi sei', parts: ['persona', 'curriculum', 'il-tuo-cv', 'cosa-hai', 'elimina'] },
  { id: 'avvisi', label: 'Avvisi', parts: ['avvisi'] },
  { id: 'ai', label: 'AI e voti', parts: ['gusti', 'avanzate'] },
];

export const FIRST_PROFILE_TAB: ProfileTab = 'cerca';

/** The tab of Profilo holding a section; none for a section of another page */
export function profileTabOf(section: SectionId): ProfileTab | undefined {
  return PROFILE_TABS.find((t) => (t.parts as readonly SectionId[]).includes(section))?.id;
}

/** The address of a tab of Profilo */
export const profileHash = (tab: ProfileTab): string => `#profilo/${tab}`;

/** The tab of Profilo in an address ("#profilo/dove"); none for another page or for Profilo without one */
export function profileTabFromHash(hash: string): ProfileTab | undefined {
  const [page, tab] = hash.split('/');
  if (page !== '#profilo') return undefined;
  return PROFILE_TABS.find((t) => t.id === tab)?.id;
}

/**
 * The profile's fields each tab edits and «Salva» saves (the CVs save on their own, like how often the AI learns from
 * the ratings: no field of «AI e voti» waits for «Salva»)
 */
const TAB_FIELDS: Record<ProfileTab, readonly (keyof Profile)[]> = {
  cerca: ['tracks', 'shiftsOk', 'minNetMonthly', 'notes', 'exclude'],
  dove: ['home', 'location', 'travel', 'commute'],
  'chi-sei': ['name', 'birthYear', 'naspi', 'has'],
  avvisi: ['notify'],
  ai: [],
};

/**
 * The tabs holding edits not saved yet (a dot on each), in the tabs' order: the profile's fields, and the parts that
 * save on their own (`own`: «Correggi» in what the AI learned, with its own entry in lib/dirty.ts) that have some
 */
export function editedTabs(draft: Profile, saved: Profile, own: readonly ProfilePart[] = []): ProfileTab[] {
  const same = (key: keyof Profile) => JSON.stringify(draft[key]) === JSON.stringify(saved[key]);
  return PROFILE_TABS
    .filter((t) => TAB_FIELDS[t.id].some((key) => !same(key)) || own.some((part) => t.parts.includes(part)))
    .map((t) => t.id);
}

/** Something to fix in a tab of the saved profile, marked on it so it is seen from any tab */
export interface TabProblem {
  tab: ProfileTab;
  text: string;
}

/** The home address that OpenStreetMap could not place: no distances until it is fixed, in «Dove» */
export function tabProblems(saved: Profile): TabProblem[] {
  return saved.home?.address && saved.home.lat === undefined ? [{ tab: 'dove', text: 'indirizzo di casa non trovato' }] : [];
}

/**
 * The tab Profilo opens on after the profile changed (a new one, one deleted, another picked): the first, like the
 * lists of Annunci that start again from «Da vedere». The first profile loaded keeps the tab in the address
 */
export function profileTabAfter(before: string | undefined, now: string | undefined, tab: ProfileTab): ProfileTab {
  return before !== undefined && before !== now ? FIRST_PROFILE_TAB : tab;
}
