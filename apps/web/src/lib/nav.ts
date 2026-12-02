// The pages of the web UI and the header that opens them. Annunci and Profilo are the tabs of the person looking
// for work; Impostazioni and Stato, for whoever installed Job Radar, sit behind «Gestione»: one more tab in the
// header, with the two as sub-tabs. Each page keeps its own address and title.
// No DOM types here: tested with the server's tests.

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

/** The page in the address ("#profilo"), so a reload or a bookmark opens it */
const HASH: Record<Tab, string> = { jobs: 'annunci', profile: 'profilo', settings: 'impostazioni', status: 'stato' };
export const hashOf = (tab: Tab): string => `#${HASH[tab]}`;
export const tabFromHash = (hash: string): Tab => TABS.find((t) => hashOf(t) === hash) ?? 'jobs';

export const isManage = (tab: Tab): tab is ManageTab => tab === 'settings' || tab === 'status';

/**
 * Why «Gestione» and its «Stato» show a red dot: the AI can't be reached (the same rule as Stato's), or Stato
 * lists a problem. Never in the demo's screenshot view, which has no AI server.
 */
export type Trouble = 'ai' | 'problems';
export function troubleOf(aiDown: boolean, problems: number, screenshot: boolean): Trouble | null {
  if (screenshot) return null;
  return aiDown ? 'ai' : problems > 0 ? 'problems' : null;
}
export const TROUBLE_TEXT: Record<Trouble, string> = { ai: 'AI non raggiungibile', problems: 'Qualcosa non funziona' };

/**
 * The page «Gestione» opens: Stato while its red dot is on (that is where the problem is explained), else the
 * one of the two seen last on this page, else Impostazioni
 */
export const manageTarget = (trouble: Trouble | null, last: ManageTab | undefined): ManageTab =>
  trouble ? 'status' : last ?? 'settings';
