import { useCallback, useEffect, useRef, useState } from 'react';
import type { NotificationList, Profile } from '../api.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import type { NotificationGo } from '../lib/notifications.ts';
import {
  freshRows, latestAt, readPref, SYSTEM_TITLE, systemMessages, systemNote, systemSupport, TURNED_ON_TEXT, writePref,
  type SystemMessage, type SystemPref, type SystemProblem,
} from '../lib/systemNotifications.ts';

/** The switch in the bell's panel: on or off, whether it can be used here, and the words under it */
export interface SystemNotifications {
  on: boolean;
  usable: boolean;
  note: string;
  turn: (on: boolean) => void;
}

/**
 * «Notifiche sul computer» (#262): each time the bell's list changes, its new rows become the system's notifications,
 * when this device turned them on and the person isn't looking at the page. A click on one (in a browser) brings the
 * page forward on the row's place, as the bell does
 */
export function useSystemNotifications(
  list: NotificationList,
  profiles: readonly Pick<Profile, 'id' | 'name'>[],
  onGo: (to: NotificationGo) => void,
): SystemNotifications {
  const [support] = useState(() => systemSupport(globalThis));
  const [pref, setPref] = useState<SystemPref>(readPref);
  const [problem, setProblem] = useState<SystemProblem | null>(null);
  const desktop = inAppWindow();
  const goRef = useRef(onGo);
  goRef.current = onGo;
  const save = (p: SystemPref) => {
    writePref(p);
    setPref(p);
  };

  const show = useCallback((m: Pick<SystemMessage, 'tag' | 'body' | 'go'>): boolean => {
    try {
      // The app's own icon in a browser; the desktop app's notifications carry the app's
      const n = new Notification(SYSTEM_TITLE, desktop ? { body: m.body, tag: m.tag } : { body: m.body, tag: m.tag, icon: '/icon-192.png' });
      n.onclick = () => {
        window.focus();
        if (m.go) goRef.current(m.go);
        n.close?.();
      };
      return true;
    } catch {
      // A phone's browser has the API but shows notifications only from a service worker
      return false;
    }
  }, [desktop]);

  useEffect(() => {
    if (!pref.on || support !== 'ok') return;
    const next = latestAt(list, pref.since);
    if (next === pref.since) return;
    const rows = freshRows(list, pref.since);
    save({ on: true, since: next });
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    if (Notification.permission !== 'granted') return;
    for (const m of systemMessages(rows, profiles)) show(m);
  }, [list, pref, support, profiles, show]);

  const turn = useCallback((on: boolean) => {
    setProblem(null);
    if (!on) return save({ on: false, since: '' });
    void (async () => {
      const allowed = Notification.permission === 'granted' || (await Notification.requestPermission()) === 'granted';
      if (!allowed) return setProblem('denied');
      if (!show({ tag: 'job-radar-on', body: TURNED_ON_TEXT })) return setProblem('failed');
      // From the newest row the server sent, not this device's clock, which may be ahead
      save({ on: true, since: latestAt(list, '') });
    })();
  }, [list, show]);

  // Blocked in the browser's settings after they were turned on: said under the switch
  const said = problem ?? (support === 'ok' && Notification.permission === 'denied' ? 'denied' : null);
  return { on: pref.on, usable: support === 'ok' && said !== 'failed', note: systemNote(support, said, desktop), turn };
}
