import { useEffect, useRef } from 'react';
import { ButtonLink, Stack, Surface, Text, Title, useBreakpoints } from '@viraui/react';
import type { Activity, Person, Profile, Status } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { inPage } from '../components/SectionNav.tsx';
import { focusLost } from '../lib/a11y.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import { manageIndex, type Subject } from '../lib/managePage.ts';
import { hashOf, subjectHash, TAB_LABEL, type ManageTab } from '../lib/nav.ts';
import { focusPage } from '../lib/reveal.ts';
import type { Go, SectionId } from '../lib/sections.ts';
import { stepsLeft } from '../lib/statusPage.ts';
import { StatusView } from '../status/StatusView.tsx';
import { SettingsView } from './SettingsView.tsx';

/**
 * Impostazioni, behind the gear: its subjects at the left, each with how it is going, and the chosen one at the right
 * (Stato until then). On a phone the subjects come first, then the one opened, with the way back
 */
export function ManageView({ tab, subject, status, statusError, activity, live, profile, profilesCount, me, go, onRefresh, onStatus, onSubject }: {
  tab: ManageTab;
  /** The subject in the address; none, or one that isn't here: the index */
  subject: string | undefined;
  status: Status | undefined;
  /** Why the last one didn't come */
  statusError: string | undefined;
  activity: Activity | undefined;
  live: boolean;
  profile: Profile | undefined;
  profilesCount: number;
  me: Person | null;
  go: Go;
  onRefresh: () => void;
  onStatus: () => void;
  onSubject: (id?: SectionId) => void;
}) {
  const wide = useBreakpoints('medium');
  const index = useRef<HTMLElement>(null);
  // How each is going, kept fresh while the page is open
  useEffect(() => {
    const data = window.setInterval(onRefresh, 60_000);
    return () => window.clearInterval(data);
  }, [onRefresh]);

  // The subjects are there at once, how they are going once the server says it: a slow or failed answer closes nothing
  const desktop = status?.desktop ? (inAppWindow() ? 'window' : 'elsewhere') : null;
  const todo = status ? stepsLeft(status, activity, desktop).todo.length : 0;
  const entries = manageIndex(status, activity, todo, Boolean(me), status ? desktop === 'window' : inAppWindow());
  const chosen: Subject | undefined = tab === 'status' ? 'stato' : entries.find((e) => e.id === subject)?.id;
  const shown = chosen ?? (wide ? 'stato' : undefined);

  // On a phone the index and the subject take each other's place, with what had the focus: it goes to the page opened,
  // and back to the entry it came from
  const before = useRef(shown);
  useEffect(() => {
    const left = before.current;
    before.current = shown;
    // On a low screen the index scrolls: the one on screen is never out of its sight
    index.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    if (left === shown || !focusLost(document.activeElement, document.body)) return;
    if (shown) focusPage();
    else index.current?.querySelector<HTMLElement>(`[data-subject="${left}"]`)?.focus();
  }, [shown]);

  return (
    <div className="manage">
      {(wide || !shown) && (
        <nav className="manage-index" aria-label={TAB_LABEL.settings} ref={index}>
          <Title size="5" lineHeight="s" render={<h2 />}>{TAB_LABEL.settings}</Title>
          <ul>
            {entries.map((e) => (
              <li key={e.id}>
                <Surface color={shown === e.id ? 1 : undefined} hoverColor={2} border={shown === e.id ? 'all' : undefined} radius="m" overflow="hidden">
                  <Stack hPadding="m" vPadding="m" rowGap="s" className="manage-link" render={(
                    <a href={e.id === 'stato' ? hashOf('status') : subjectHash(e.id)} data-subject={e.id}
                      aria-current={shown === e.id ? 'page' : undefined} onClick={(ev) => {
                        if (!inPage(ev)) return;
                        ev.preventDefault();
                        if (e.id === 'stato') onStatus();
                        else onSubject(e.id);
                      }} />
                  )}>
                    <Text weight="semibold">{e.label}</Text>
                    {e.line && <Text size="s" tone="muted"><span className={`dot ${e.line.tone}`} aria-hidden="true" /> {e.line.text}</Text>}
                    {!status && <Text size="s" aria-hidden="true">&nbsp;</Text>}
                  </Stack>
                </Surface>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {shown && (
        <div className="manage-page">
          {!wide && (
            <ButtonLink size="s" variant="flat" className="manage-back" addon={<Icon d={ICON.back} />} href={subjectHash()} onClick={(e) => {
              if (!inPage(e)) return;
              e.preventDefault();
              onSubject();
            }}>{TAB_LABEL.settings}</ButtonLink>
          )}
          {shown === 'stato'
            ? <StatusView status={status} error={statusError} onRetry={onRefresh} activity={activity} live={live} profile={profile}
              profilesCount={profilesCount} go={go} />
            : <SettingsView section={shown} status={status} statusError={statusError} onChanged={onRefresh} go={go} me={me} />}
        </div>
      )}
    </div>
  );
}
