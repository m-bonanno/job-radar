// The bell in the header (#262): how many it lists, how long a row stays, and the words of the rows the server writes.

/** The newest rows the bell lists */
export const NOTIFICATIONS_SHOWN = 50;
/** A row read this many days ago goes */
export const NOTIFICATION_READ_DAYS = 30;
/** Any row goes after this many days, read or not */
export const NOTIFICATION_MAX_DAYS = 90;

/** «1 annuncio nuovo da 80 in su», «3 annunci nuovi da 80 in su» */
export const postingsText = (count: number, minScore: number): string =>
  `${count} ${count === 1 ? 'annuncio nuovo' : 'annunci nuovi'} da ${minScore} in su`;

/** «Candidatura senza risposta da 9 giorni: Segretario/a · Atlas» */
export const followUpText = (days: number, title: string, employer: string | null): string =>
  `Candidatura senza risposta da ${days} ${days === 1 ? 'giorno' : 'giorni'}: ${title}${employer ? ` · ${employer}` : ''}`;

/** «È disponibile Job Radar v0.61.0» */
export const updateText = (version: string): string => `È disponibile Job Radar ${version}`;

/** The number on the bell: «9+» past nine, nothing at none */
export const unreadBadge = (unread: number): string => (unread <= 0 ? '' : unread > 9 ? '9+' : String(unread));
