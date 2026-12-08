import type { NotificationList, Profile } from '../api.ts';
import type { SystemNotifications } from '../hooks/useSystemNotifications.ts';
import { bellBadge, bellLabel, emptyText, notificationGo, rowNote, type NotificationGo } from '../lib/notifications.ts';
import { Icon, ICON } from './Icon.tsx';
import { Popover } from './Popover.tsx';

/**
 * The bell next to the logo (#262): the number of unread rows on it; a click opens the list, newest first. A row
 * leads to its page and is read from then on; «Segna tutto come letto» reads them all. Each person sees their own
 * profiles' rows, and whoever manages Job Radar the new versions and the problems too. At the bottom, «Notifiche sul
 * computer»: the same rows as the system's notifications, on this device. Nothing leaves the computer
 */
export function NotificationsBell(props: {
  list: NotificationList;
  profiles: readonly Pick<Profile, 'id' | 'name'>[];
  manage: boolean;
  onRead: (ids?: number[]) => Promise<void>;
  onGo: (to: NotificationGo) => void;
  system: SystemNotifications;
}) {
  const { list, profiles, manage, onRead, onGo, system } = props;
  const badge = bellBadge(list);
  const read = (ids?: number[]) => void onRead(ids).catch(() => undefined);
  return (
    <Popover className="bell" buttonLabel={bellLabel(list.unread)} buttonTitle="Notifiche" button={(
      <>
        <Icon d={ICON.bell} />
        {badge && <span className="bell-count" aria-hidden="true">{badge}</span>}
      </>
    )}>
      {(close) => (
        <div className="bell-panel">
          <div className="bell-head">
            <h3>Notifiche</h3>
            {list.unread > 0 && <button type="button" className="link" onClick={() => read()}>Segna tutto come letto</button>}
          </div>
          {list.items.length === 0 ? <p className="muted small">{emptyText(manage)}</p> : (
            <ul className="bell-list">
              {list.items.map((n) => (
                <li key={n.id} className={n.read ? 'read' : 'unread'}>
                  <button type="button" onClick={() => {
                    close();
                    if (!n.read) read([n.id]);
                    onGo(notificationGo(n));
                  }}>
                    <span className="bell-text">
                      {!n.read && <span className="dot accent" aria-hidden="true" />}
                      {!n.read && <span className="sr-only">Da leggere: </span>}
                      {n.text}
                    </span>
                    <span className="bell-note">{rowNote(n, profiles)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="bell-foot">
            <label className="check">
              <input type="checkbox" checked={system.on && system.usable} disabled={!system.usable} aria-describedby="bell-system-note"
                onChange={(e) => system.turn(e.target.checked)} />
              Notifiche sul computer
            </label>
            <p className="muted small" id="bell-system-note">{system.note}</p>
          </div>
        </div>
      )}
    </Popover>
  );
}
