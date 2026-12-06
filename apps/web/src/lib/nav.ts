// The pages of the web UI and the header that opens them. Annunci and Profilo are the tabs of the person looking
// for work; Impostazioni and Stato, for whoever installed Job Radar, sit behind «Gestione»: one more tab in the
// header, with the two as sub-tabs. Each page keeps its own address and title.
// No DOM here: tested in Node (apps/web/test).

import type { AiState } from '../../../../shared/activity.ts';

export type Tab = 'jobs' | 'profile' | 'settings' | 'status';
/** The pages behind «Gestione» */
export type ManageTab = 'settings' | 'status';

const TABS: readonly Tab[] = ['jobs', 'profile', 'settings', 'status'];
/** The job seeker's tabs, the first ones in the header */
export const SEEKER_TABS = ['jobs', 'profile'] as const satisfies readonly Tab[];
/** The sub-tabs of «Gestione», in their order */
export const MANAGE_TABS = ['settings', 'status'] as const satisfies readonly ManageTab[];

/** Each page's name: on its tab and in the browser tab's title */
export const TAB_LABEL: Record<Tab, string> = { jobs: 'Annunci', profile: 'Profilo', settings: 'Impostazioni', status: 'Stato' };
export const MANAGE_LABEL = 'Gestione';

/**
 * The page in the address ("#profilo"), so a reload or a bookmark opens it. After a "/" the page's own tab
 * ("#profilo/dove", lib/profileTabs.ts)
 */
const HASH: Record<Tab, string> = { jobs: 'annunci', profile: 'profilo', settings: 'impostazioni', status: 'stato' };
export const hashOf = (tab: Tab): string => `#${HASH[tab]}`;
export const tabFromHash = (hash: string): Tab => {
  const page = hash.split('/')[0];
  return TABS.find((t) => hashOf(t) === page) ?? 'jobs';
};

export const isManage = (tab: Tab): tab is ManageTab => tab === 'settings' || tab === 'status';

/**
 * Why «Gestione» shows a dot: red when the AI can't be reached (the same rule as Stato's) or Stato lists a problem,
 * amber for a step still to take: the AI to install, every source switched off (nothing is searched), or a newer
 * Job Radar to install (#160). Never in the demo's screenshot view, which has no AI server.
 */
export type Trouble = 'ai' | 'problems' | 'setup' | 'nosource' | 'update';
export function troubleOf(ai: AiState, problems: number, sourcesOn: boolean, screenshot: boolean, update = false): Trouble | null {
  if (screenshot) return null;
  if (ai === 'down') return 'ai';
  if (problems > 0) return 'problems';
  if (ai === 'setup') return 'setup';
  if (!sourcesOn) return 'nosource';
  return update ? 'update' : null;
}
export const TROUBLE_TEXT: Record<Trouble, string> = {
  ai: 'AI non raggiungibile', problems: 'Qualcosa non funziona', setup: 'AI da installare', nosource: 'Nessuna fonte accesa',
  update: 'Nuova versione disponibile',
};
/** The dot's colour: red for a problem, amber for a step */
export const troubleTone = (trouble: Trouble): 'bad' | 'mid' => (trouble === 'ai' || trouble === 'problems' ? 'bad' : 'mid');

/**
 * Where «Gestione» opens: Stato while its red dot is on (that is where the problem is explained), the place where an
 * amber step is taken (in Impostazioni, or Stato's «Aggiornamenti»), else the one of the two pages seen last, else
 * Impostazioni
 */
export function manageTarget(trouble: Trouble | null, last: ManageTab | undefined): {
  tab: ManageTab; section?: 'modello' | 'fonti' | 'aggiornamenti';
} {
  if (trouble === 'setup') return { tab: 'settings', section: 'modello' };
  if (trouble === 'nosource') return { tab: 'settings', section: 'fonti' };
  if (trouble === 'update') return { tab: 'status', section: 'aggiornamenti' };
  return { tab: trouble ? 'status' : last ?? 'settings' };
}
