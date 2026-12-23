// The pages of the web UI and the header that opens them: the four lists of postings and Profilo for the person looking
// for work, with «La mia carriera» (opened from their menu and from «Il tuo CV»); behind the gear Impostazioni, for
// whoever manages Job Radar, with Stato as its first subject. Each page keeps its own address and title. On a phone the
// lists and Profilo are a bar at the bottom of the screen (shell.css).
// No DOM here: tested in Node (apps/web/test).

import type { ActivityLine, AiState } from '../../../../shared/activity.ts';
import type { ArchiveBucket } from '../../../../shared/types.ts';
import { INBOX_DAYS } from './constants.ts';
import { SETUP_TITLE, type StepId } from './onboarding.ts';
import { profileHash, profileTabFromHash, profileTabOf } from './profileTabs.ts';
import type { SectionId } from './sections.ts';

export type Tab = 'jobs' | 'profile' | 'career' | 'settings' | 'status';
/** The pages behind the gear */
export type ManageTab = 'settings' | 'status';

const TABS: readonly Tab[] = ['jobs', 'profile', 'career', 'settings', 'status'];

/** Each page's name: in the header and in the browser tab's title */
export const TAB_LABEL: Record<Tab, string> = {
  jobs: 'Annunci', profile: 'Profilo', career: 'La mia carriera', settings: 'Impostazioni', status: 'Stato',
};

/**
 * The page in the address ("#profilo"), so a reload or a bookmark opens it. After a "/" a part of the page
 * ("#profilo/dove", lib/profileTabs.ts)
 */
const HASH: Record<Tab, string> = { jobs: 'annunci', profile: 'profilo', career: 'carriera', settings: 'impostazioni', status: 'stato' };
export const hashOf = (tab: Tab): string => `#${HASH[tab]}`;
export const tabFromHash = (hash: string): Tab => {
  const page = hash.split('/')[0];
  return TABS.find((t) => hashOf(t) === page) ?? 'jobs';
};

/** The four lists of postings, in the header's order: each has its own address, like a page */
export type JobList = 'inbox' | 'saved' | 'applied' | 'archive';
export const LISTS: readonly { id: JobList; label: string; hash: string }[] = [
  { id: 'inbox', label: 'Da vedere', hash: '#annunci' },
  { id: 'saved', label: 'Salvati', hash: '#salvati' },
  { id: 'applied', label: 'Candidature', hash: '#candidature' },
  { id: 'archive', label: 'Archivio', hash: '#archivio' },
];
const listOf = (list: JobList) => LISTS.find((l) => l.id === list)!;
export const listLabel = (list: JobList): string => listOf(list).label;
/** The archive's own lists, in its address */
const ARCHIVE_PART: Record<ArchiveBucket, string> = { hidden: 'nascosti', expired: 'scaduti', old: 'vecchi', filtered: 'esclusi' };
export const ARCHIVE_LABEL: Record<ArchiveBucket, string> = {
  hidden: 'Nascosti da te', expired: 'Scaduti', old: `Più vecchi di ${INBOX_DAYS} giorni`, filtered: 'Esclusi dal profilo',
};
/** The address of a list (with which of the archive's), and of a posting open in it ("#annunci/freehire%3Aabc", "#archivio/scaduti/…") */
export const listHash = (list: JobList, jobId?: string | null, archive?: ArchiveBucket): string =>
  [listOf(list).hash, list === 'archive' && archive && ARCHIVE_PART[archive], jobId && encodeURIComponent(jobId)].filter(Boolean).join('/');
export const listFromHash = (hash: string): JobList => LISTS.find((l) => l.hash === hash.split('/')[0])?.id ?? 'inbox';
/** Which of the archive's lists an address names, if any */
export const archiveFromHash = (hash: string): ArchiveBucket | undefined => {
  const [page, part] = hash.split('/');
  return page === listHash('archive') ? (Object.keys(ARCHIVE_PART) as ArchiveBucket[]).find((b) => ARCHIVE_PART[b] === part) : undefined;
};
/** The address of a posting in the list it is in */
export const postingHash = (list: Exclude<JobList, 'archive'> | ArchiveBucket, jobId: string): string =>
  (Object.hasOwn(ARCHIVE_PART, list) ? listHash('archive', jobId, list as ArchiveBucket) : listHash(list as JobList, jobId));
/** The posting in a list's address */
export function jobFromHash(hash: string): string | null {
  const [page, ...rest] = hash.split('/');
  const jobId = rest[archiveFromHash(hash) ? 1 : 0];
  if (!jobId || !LISTS.some((l) => l.hash === page)) return null;
  try {
    return decodeURIComponent(jobId);
  } catch {
    return null; // cut or mistyped
  }
}

/** The subject of Impostazioni in an address ("#impostazioni/fonti"); without one, its index */
export const subjectHash = (subject?: string): string => `${hashOf('settings')}${subject ? `/${subject}` : ''}`;
export const subjectFromHash = (hash: string): string | undefined => {
  const [page, subject] = hash.split('/');
  return page === hashOf('settings') ? subject : undefined;
};

/** The address of a page, or of the part of it that holds a section */
export const sectionHash = (tab: Tab, section?: SectionId): string =>
  (tab === 'settings' ? subjectHash(section) : tab === 'profile' ? profileHash(section && profileTabOf(section)) : hashOf(tab));

/** The page in an address, a step of its own for the browser's «Indietro»: each list (with the posting open in it), each part of
 * Impostazioni and Profilo */
export const pageOf = (hash: string): string => {
  const tab = tabFromHash(hash);
  if (tab === 'profile') return profileHash(profileTabFromHash(hash));
  return tab === 'jobs' ? listHash(listFromHash(hash)) : tab === 'settings' ? subjectHash(subjectFromHash(hash)) : hashOf(tab);
};
/** The page whose unsaved edits leaving an address would lose: Profilo's parts are one form */
export const formOf = (hash: string): string => (tabFromHash(hash) === 'profile' ? hashOf('profile') : pageOf(hash));

export const isManage = (tab: Tab): tab is ManageTab => tab === 'settings' || tab === 'status';

/**
 * Why the status icon is amber: a step still to take, the AI to install or every source switched off (nothing is
 * searched). The index of Impostazioni says it on its line too (lib/managePage.ts). Problems that last ring the bell
 * (#262), and a newer Job Radar has «Nuova versione» (#261).
 * Never in the demo's screenshot view, which has no AI server. One alarm for one problem (#248): not for the AI to
 * install while «Primi passi» shows its step still open, nor for the sources while it shows theirs (`inBox`: the ids
 * of the required steps still open in the box above the jobs).
 */
export type Trouble = 'setup' | 'nosource';
export function troubleOf(s: { ai: AiState; sourcesOn: boolean; screenshot?: boolean; inBox?: readonly StepId[] }): Trouble | null {
  if (s.screenshot) return null;
  if (s.ai === 'setup' && !s.inBox?.includes('model')) return 'setup';
  return !s.sourcesOn && !s.inBox?.includes('source') ? 'nosource' : null;
}

/**
 * Where a line of the status panel leads (whoever manages Job Radar): the AI to install where «Primi
 * passi» asks for it too, its screen of the guide, while the box shows that step (`aiInGuide`), else Impostazioni →
 * «Modello AI»; no source on, Impostazioni → «Fonti», where every source has its switch; anything else, Stato
 */
export type StatusTarget = { guide: 'model' } | { tab: ManageTab; section?: 'modello' | 'fonti' };
export function statusTarget(line: ActivityLine['id'], aiInGuide: boolean): StatusTarget {
  if (line === 'setup') return aiInGuide ? { guide: 'model' } : { tab: 'settings', section: 'modello' };
  if (line === 'nosource') return { tab: 'settings', section: 'fonti' };
  return { tab: 'status' };
}
/** Its name on the button: «Apri Primi passi» */
export const statusTargetName = (t: StatusTarget): string => ('guide' in t ? SETUP_TITLE : TAB_LABEL[t.tab]);
