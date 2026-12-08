// «Notifiche sul computer» (#262, step 2): the bell's new rows also as the system's notifications, while Job Radar is
// open and the person isn't looking at it. Opt-in on each device, kept in this browser (in the desktop app, in its
// window's own storage). In a browser it is the Notification API, which works only in a secure context (127.0.0.1,
// localhost, an https address); in the desktop app's window the notification plugin's script makes the same API the
// computer's own, also while the window is hidden in the tray (apps/desktop). Nothing leaves the computer: no push
// server, nothing with the page closed. No DOM here beyond localStorage: tested in Node (apps/web/test).

import type { AppNotification, NotificationList, Profile } from '../../../../shared/types.ts';
import { notificationGo, type NotificationGo } from './notifications.ts';

/** The notifications' title; the row's text is the body */
export const SYSTEM_TITLE = 'Job Radar';
/** At most this many at once: past it, the last one says how many more are in the bell */
export const SYSTEM_MAX = 3;

/** Whether this page can show them at all: not from a plain http address of the home network, not without the API */
export type SystemSupport = 'ok' | 'insecure' | 'missing';
/** Why turning them on didn't work: the browser said no, or it has the API but can't show one (a phone's browser) */
export type SystemProblem = 'denied' | 'failed';

export function systemSupport(env: { isSecureContext?: boolean; Notification?: unknown }): SystemSupport {
  if (env.isSecureContext === false) return 'insecure';
  return typeof env.Notification === 'function' ? 'ok' : 'missing';
}

/** What this device chose: on or off, and the newest row already told (or seen when they were turned on) */
export interface SystemPref {
  on: boolean;
  since: string;
}

const PREF_KEY = 'job-radar:system-notifications';
const OFF: SystemPref = { on: false, since: '' };

export function readPref(): SystemPref {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? 'null') as Partial<SystemPref> | null;
    return p && p.on === true && typeof p.since === 'string' ? { on: true, since: p.since } : OFF;
  } catch {
    return OFF;
  }
}

export function writePref(p: SystemPref): void {
  try {
    if (p.on) localStorage.setItem(PREF_KEY, JSON.stringify(p));
    else localStorage.removeItem(PREF_KEY);
  } catch {
    // storage blocked: the choice lasts until the page reloads
  }
}

/** The newest moment in the list, or `since` when nothing is newer: what is told stays told */
export const latestAt = (list: NotificationList, since: string): string =>
  list.items.reduce((max, n) => (n.at > max ? n.at : max), since);

/** The rows to tell: unread, not a problem that is over, new or grown since the last told, newest first */
export const freshRows = (list: NotificationList, since: string): AppNotification[] =>
  list.items.filter((n) => !n.read && !n.ended && n.at > since).sort((a, b) => b.at.localeCompare(a.at));

/** One notification: its tag (the same row's next one takes its place), its words and where a click leads */
export interface SystemMessage {
  tag: string;
  body: string;
  go?: NotificationGo;
}

/** The notifications for the fresh rows: at most SYSTEM_MAX, whose profile when the person sees more than one */
export function systemMessages(rows: readonly AppNotification[], profiles: readonly Pick<Profile, 'id' | 'name'>[]): SystemMessage[] {
  const one = (n: AppNotification): SystemMessage => {
    const name = profiles.length > 1 && n.profileId ? profiles.find((p) => p.id === n.profileId)?.name : undefined;
    return { tag: `job-radar-${n.id}`, body: name ? `${n.text} (per ${name})` : n.text, go: notificationGo(n) };
  };
  if (rows.length <= SYSTEM_MAX) return rows.map(one);
  const shown = rows.slice(0, SYSTEM_MAX - 1);
  const more = rows.length - shown.length;
  return [...shown.map(one), { tag: 'job-radar-more', body: `E altre ${more} novità: sono nella campanella.` }];
}

/** Shown as the switch is turned on, so the person sees at once what they look like (and that they work) */
export const TURNED_ON_TEXT = 'Le notifiche sul computer sono accese.';

/** Under the switch: what it does here, or why it can't */
export function systemNote(support: SystemSupport, problem: SystemProblem | null, desktop: boolean): string {
  if (support === 'insecure') {
    return 'Da questo indirizzo il browser non le permette. Funzionano nell\'app per il computer, o aprendo Job Radar ' +
      'sul computer dove è installato.';
  }
  if (support === 'missing' || problem === 'failed') {
    return 'Questo browser non le mostra. Sul telefono gli avvisi arrivano con Telegram.';
  }
  if (problem === 'denied') return 'Il browser le ha bloccate: si riattivano dalle impostazioni del sito, nel browser.';
  return desktop
    ? 'Le novità della campanella anche come notifiche del computer, pure con la finestra chiusa, finché Job Radar è acceso.'
    : 'Le novità della campanella anche come notifiche, quando la pagina è aperta ma non la stai guardando. Solo in ' +
      'questo browser.';
}
