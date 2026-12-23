import { Badge, Button, IconButton, Separator, SROnly, Stack, Surface, Switch, Text } from '@viraui/react';
import type { NotificationList, Profile } from '../api.ts';
import type { SystemNotifications } from '../hooks/useSystemNotifications.ts';
import { badgeFrom } from '../lib/badge.ts';
import { bellLabel, emptyText, notificationGo, rowNote, type NotificationGo } from '../lib/notifications.ts';
import { Icon, ICON } from './Icon.tsx';
import { Popover } from './Popover.tsx';
import { Hint, Row } from './Section.tsx';

/**
 * The bell in the header (#262): the number of unread rows on it; a click opens the list, newest first. A row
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
  const read = (ids?: number[]) => void onRead(ids).catch(() => undefined);
  return (
    <Badge show={list.unread > 0} count={list.unread} maxCount={9} color="red" style={badgeFrom('65%', list.unread > 9 ? 2 : 1)}>
      <Popover title="Notifiche" trigger={<IconButton variant="flat" aria-label={bellLabel(list.unread)} title="Notifiche" icon={<Icon d={ICON.bell} />} />}>
        {(close) => (
          <Stack rowGap="m">
            {list.unread > 0 && <Row><Button size="s" variant="secondary" onClick={() => read()}>Segna tutto come letto</Button></Row>}
            {list.items.length === 0 ? <Hint>{emptyText(manage)}</Hint> : (
              <Stack rowGap="s" hPadding={[0, 0]} render={<ul />}>
                {list.items.map((n) => (
                  <Stack key={n.id} render={<li />}>
                    <Stack rowGap="s" hPadding="s" vPadding="s" fullWidth render={(
                      <Surface color="transparent" hoverColor={2} radius="m" render={(
                        <button type="button" onClick={() => {
                          close();
                          if (!n.read) read([n.id]);
                          onGo(notificationGo(n));
                        }} />
                      )} />
                    )}>
                      <Stack direction="row" vAlign="baseline" columnGap="s">
                        {!n.read && <span className="dot busy" aria-hidden="true" />}
                        <Text align="start" weight={n.read ? undefined : 'semibold'} tone={n.read ? 'muted' : undefined}>
                          {!n.read && <SROnly>Da leggere: </SROnly>}{n.text}
                        </Text>
                      </Stack>
                      <Text size="s" tone="muted" align="start">{rowNote(n, profiles)}</Text>
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            )}
            <Separator />
            <Stack rowGap="s">
              <Switch size="m" label="Notifiche sul computer" checked={system.on && system.usable} disabled={!system.usable}
                aria-describedby="bell-system-note" onCheckedChange={system.turn} />
              <Hint id="bell-system-note">{system.note}</Hint>
            </Stack>
          </Stack>
        )}
      </Popover>
    </Badge>
  );
}
