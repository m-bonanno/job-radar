// The pages of the web UI and the header that opens them. Annunci and Profilo are the tabs of the person looking
// for work; Impostazioni and Stato, for whoever manages Job Radar, sit behind «Gestione»: one more tab in the
// header, with the two as sub-tabs. Each page keeps its own address and title. On a phone the same tabs are a bar at
// the bottom of the screen (app.css).
// No DOM here: tested in Node (apps/web/test).

import type { ActivityLine, AiState } from '../../../../shared/activity.ts';
import { SETUP_TITLE, type StepId } from './onboarding.ts';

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
 * Why «Gestione» shows a mark: a problem when the AI can't be reached (the same rule as Stato's) or Stato lists one;
 * a step still to take: the AI to install, every source switched off (nothing is searched), or a newer Job Radar to
 * install (#160). Never in the demo's screenshot view, which has no AI server. One alarm for one problem (#248): not
 * for the AI to install while «Primi passi» shows its step still open, nor for the sources while it shows theirs
 * (`inBox`: the ids of the required steps still open in the box above the jobs).
 */
export type Trouble = 'ai' | 'problems' | 'setup' | 'nosource' | 'update';
export function troubleOf(s: {
  ai: AiState; problems: number; sourcesOn: boolean; screenshot?: boolean; update?: boolean; inBox?: readonly StepId[];
}): Trouble | null {
  if (s.screenshot) return null;
  if (s.ai === 'down') return 'ai';
  if (s.problems > 0) return 'problems';
  if (s.ai === 'setup' && !s.inBox?.includes('model')) return 'setup';
  if (!s.sourcesOn && !s.inBox?.includes('source')) return 'nosource';
  return s.update ? 'update' : null;
}
export const TROUBLE_TEXT: Record<Trouble, string> = {
  ai: 'AI non raggiungibile', problems: 'Qualcosa non funziona', setup: 'AI da installare', nosource: 'Nessuna fonte accesa',
  update: 'Nuova versione disponibile',
};
/** A problem (red, a warning sign) or a step still to take (amber, a dot): not by colour alone (WCAG 1.4.1) */
export const troubleTone = (trouble: Trouble): 'bad' | 'mid' => (trouble === 'ai' || trouble === 'problems' ? 'bad' : 'mid');
/** The word beside «Gestione» on a wide screen */
export const troubleWord = (trouble: Trouble): string => (troubleTone(trouble) === 'bad' ? 'problema' : 'da fare');
/** The page of «Gestione» where it is dealt with, which carries the mark among its sub-tabs */
export const troublePage = (trouble: Trouble): ManageTab => (trouble === 'setup' || trouble === 'nosource' ? 'settings' : 'status');

/**
 * The line at the top of Impostazioni while «Gestione» has a mark (#248): what it is and the button to where it is
 * dealt with. The gear always opens the page of the two seen last; Stato says it all at its top already (its
 * problems and «Da completare»), so there is none there.
 */
export interface Callout {
  tone: 'bad' | 'mid';
  text: string;
  action: string;
  tab: ManageTab;
  section?: 'modello' | 'fonti' | 'aggiornamenti';
}
export function troubleCallout(trouble: Trouble | null, page: ManageTab): Callout | null {
  if (!trouble || page === 'status') return null;
  const tone = troubleTone(trouble);
  const text = TROUBLE_TEXT[trouble];
  if (trouble === 'setup') return { tone, text, action: "Installa l'AI", tab: 'settings', section: 'modello' };
  if (trouble === 'nosource') return { tone, text: `${text}: Job Radar non cerca annunci`, action: 'Accendi una fonte', tab: 'settings', section: 'fonti' };
  if (trouble === 'update') return { tone, text, action: 'Vedi come aggiornare', tab: 'status', section: 'aggiornamenti' };
  return { tone, text, action: 'Vedi in Stato', tab: 'status' };
}

/**
 * Where a click on the strip under the header goes (whoever manages Job Radar): the AI to install where «Primi
 * passi» asks for it too, its screen of the guide, while the box shows that step (`aiInGuide`), else Impostazioni →
 * «Modello AI»; no source on, Impostazioni → «Fonti», as the box's step does; anything else, Stato
 */
export type StripTarget = { guide: 'model' } | { tab: ManageTab; section?: 'modello' | 'fonti' };
export function stripTarget(line: ActivityLine['id'], aiInGuide: boolean): StripTarget {
  if (line === 'setup') return aiInGuide ? { guide: 'model' } : { tab: 'settings', section: 'modello' };
  if (line === 'nosource') return { tab: 'settings', section: 'fonti' };
  return { tab: 'status' };
}
/** Its name for screen readers: "…, apri Primi passi" */
export const stripTargetName = (t: StripTarget): string => ('guide' in t ? SETUP_TITLE : TAB_LABEL[t.tab]);
