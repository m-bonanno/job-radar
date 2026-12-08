// The bell in the header (#262): where a row leads, its name for screen readers, and the words around the list. No
// DOM here: tested in Node (apps/web/test).

import type { AppNotification, NotificationList, Profile } from '../../../../shared/types.ts';
import { unreadBadge } from '../../../../shared/notifications.ts';
import { timeAgo } from './format.ts';

/** Where a click on a row goes: a list of the profile's postings, or a section of Stato (whoever manages Job Radar) */
export type NotificationGo =
  | { profileId: string; view: 'inbox' | 'applied' }
  | { tab: 'status'; section?: 'aggiornamenti' };

export function notificationGo(n: AppNotification): NotificationGo {
  if (n.kind === 'postings' && n.profileId) return { profileId: n.profileId, view: 'inbox' };
  if (n.kind === 'follow-up' && n.profileId) return { profileId: n.profileId, view: 'applied' };
  if (n.kind === 'update') return { tab: 'status', section: 'aggiornamenti' };
  return { tab: 'status' };
}

/** The bell's name: «Notifiche, 3 da leggere» */
export const bellLabel = (unread: number): string => (unread > 0 ? `Notifiche, ${unread} da leggere` : 'Notifiche');

/** The number on the bell, nothing at none */
export const bellBadge = (list: NotificationList): string => unreadBadge(list.unread);

/** Under a row: when, whose (when the person sees more than one profile), and whether a problem is over */
export function rowNote(n: AppNotification, profiles: readonly Pick<Profile, 'id' | 'name'>[], now = Date.now()): string {
  const parts = [timeAgo(n.at, now)];
  const name = profiles.length > 1 && n.profileId ? profiles.find((p) => p.id === n.profileId)?.name : undefined;
  if (name) parts.push(`per ${name}`);
  if (n.ended) parts.push('risolto');
  return parts.join(' · ');
}

/** With no rows: what the bell will tell, so its use is clear from the start */
export const emptyText = (manage: boolean): string =>
  `Niente di nuovo. Qui arrivano gli annunci nuovi più adatti e i promemoria delle candidature${
    manage ? ', le versioni nuove di Job Radar e i problemi' : ''}.`;
