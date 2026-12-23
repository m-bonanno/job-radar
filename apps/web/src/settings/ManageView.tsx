import { useEffect } from 'react';
import { useBreakpoints } from '@viraui/react';
import type { Activity, Person, Profile, Status } from '../api.ts';
import { PageIndex } from '../components/PageIndex.tsx';
import { inAppWindow } from '../lib/desktopWindow.ts';
import { manageIndex, type Subject } from '../lib/managePage.ts';
import { hashOf, subjectHash, TAB_LABEL, type ManageTab } from '../lib/nav.ts';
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

  return (
    <PageIndex label={TAB_LABEL.settings} hrefOf={(id) => (id === 'stato' ? hashOf('status') : subjectHash(id))} entries={entries}
      shown={shown} wide={wide} known={Boolean(status)} maxWidth="760px" onOpen={(id) => (id === 'stato' ? onStatus() : onSubject(id))}>
      {shown && (shown === 'stato'
        ? <StatusView status={status} error={statusError} onRetry={onRefresh} activity={activity} live={live} profile={profile}
          profilesCount={profilesCount} go={go} />
        : <SettingsView section={shown} status={status} statusError={statusError} onChanged={onRefresh} go={go} me={me} />)}
    </PageIndex>
  );
}
