import { attributionOf } from '../../../shared/sources.ts';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Button, Stack, Text, Title } from '@viraui/react';
import { DEFAULT_FOLLOW_UP_DAYS, SCORE_OK } from '../../../shared/rules.ts';
import { aiNeeded, aiState, OFFLINE_TEXT, type ActivityLine } from '../../../shared/activity.ts';
import { inDemo } from './lib/demo.ts';
import { hasUnsaved, LEAVE, whenSaved } from './lib/dirty.ts';
import { useLiveData } from './hooks/useLiveData.ts';
import { useMinute } from './hooks/useMinute.ts';
import { useOnboarding, useStepsHidden } from './hooks/useOnboarding.ts';
import { onboardingView, openRequired } from './lib/onboarding.ts';
import { TransitContext } from './lib/transit.ts';
import { TelegramContext } from './lib/telegramReach.ts';
import { JobsView } from './jobs/JobsView.tsx';
import { GettingStarted } from './jobs/GettingStarted.tsx';
import type { FirstStepId } from './lib/firstSteps.ts';
import { UpdatesButton } from './status/UpdatesButton.tsx';
import { NotificationsBell } from './components/NotificationsBell.tsx';
import { useSystemNotifications } from './hooks/useSystemNotifications.ts';
import type { NotificationGo } from './lib/notifications.ts';
import { SearchBox } from './components/SearchBox.tsx';
import { StatusButton } from './components/StatusButton.tsx';
import { WindowControls } from './components/WindowControls.tsx';
import { AccountMenu } from './auth/AccountMenu.tsx';
import type { Me, Person } from './api.ts';
import { canManage, isOwnProfile } from './lib/auth.ts';
import { MainNav, ManageLink } from './components/SectionNav.tsx';
import { ProfileMenu } from './components/ProfileMenu.tsx';
import { focusPage, revealSection } from './lib/reveal.ts';
import { pageTitle } from './lib/a11y.ts';
import {
  archiveFromHash, formOf, hashOf, isManage, jobFromHash, listFromHash, listHash, listLabel, pageOf, postingHash, statusTarget, statusTargetName, subjectFromHash,
  subjectHash, TAB_LABEL, tabFromHash, troubleOf, type JobList, type Tab,
} from './lib/nav.ts';
import { inboxCount, tabCounts } from './lib/matches.ts';
import { settingsIndex, type SectionId } from './lib/sections.ts';
import { PROFILE_TABS, profileHash, profileTabAfter, profileTabFromHash, profileTabOf, type ProfileTab } from './lib/profileTabs.ts';
import { readShot } from './lib/shot.ts';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { NoticeLine } from './components/Section.tsx';
import { Loading, OpenStatoContext, Waiting } from './components/Status.tsx';
import { inAppWindow, pageScroller, scrollByKeys } from './lib/desktopWindow.ts';

const REMOTE_PLACE = /remoto|remote|smart working|italia|italy/i;

/** ?static=1: the screenshot view of the demo (lib/shot.ts) */
const SHOT = readShot(window.location.search);
/** No profiles yet: the same empty list each time, so the notifications' hook isn't run again for nothing */
const NO_PROFILES: readonly { id: string; name: string }[] = [];

/** Over the page: what isn't working, what changed, the way back to the guide */
const TopNotice = (props: ComponentProps<typeof NoticeLine>) => <Stack vPadding={['m', 0]}><NoticeLine {...props} /></Stack>;

/**
 * The app once in: `person` is who is signed in (AUTH_MODE=household; null without sign-in). Members don't get
 * Impostazioni and Stato: their address opens the list for them. `thisComputer`: the page is open on the computer where
 * Job Radar runs (AuthState), where alone whoever manages it can take their PIN away.
 */
export function App({ person = null, thisComputer = true, onPerson, onRefresh, onSignOut }: {
  person?: Me | null;
  thisComputer?: boolean;
  onPerson?: (p: Person) => void;
  /** Ask again who is signed in: their photo, or which profile is theirs, changed */
  onRefresh?: () => void;
  onSignOut?: () => void;
}) {
  const manage = canManage(person);
  const [shownTab, setTabState] = useState<Tab>(() => tabFromHash(window.location.hash));
  // The list of postings on screen, and the subject of Impostazioni (none: its index)
  const [list, setList] = useState<JobList>(() => listFromHash(window.location.hash));
  const [subject, setSubject] = useState(() => subjectFromHash(window.location.hash));
  // The part of Profilo on screen ("#profilo/dove"; none: its index)
  const [profileTab, setProfileTab] = useState(() => profileTabFromHash(window.location.hash));
  const tab: Tab = !manage && isManage(shownTab) ? 'jobs' : shownTab;
  const [creating, setCreating] = useState(false);
  // The guide «Primi passi» after a new profile, in place of the jobs, and the screen it is on (also opened from the
  // box above the jobs, and from the status panel for the AI to install)
  const [guide, setGuide] = useState<{ profileId: string; step: FirstStepId }>();
  const {
    profiles, profileId, setProfileId: loadProfile, matches, matchesFor, seenPlaces: allPlaces, exclusions: exclusionCounts,
    languageExclusions,
    listVersion, tasteVersion, patchMatch, onMatch, hold, patchProfile, status, statusError, activity, loadStatus, live, loading, error,
    reload, notifications, readNotifications,
  } = useLiveData();

  // Leaving unsaved edits asks first (sections, profiles) in a dialog of the page, and goes on only on a yes;
  // closing the page asks the browser
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const ask = (leave: () => void) => setLeaving(() => leave);
  // Another page is a step of its own for the browser's «Indietro», read from its top
  const visit = (hash: string) => {
    if (pageOf(hash) === pageOf(window.location.hash)) {
      // The list of the archive and the posting open stay in the address (JobsView)
      const here = window.location.hash;
      if (jobFromHash(here) === null && !archiveFromHash(here)) window.history.replaceState(window.history.state, '', hash);
      return;
    }
    // Where this one was left, for «Indietro» (onHash): the browser looks for it before the page is drawn again
    window.history.replaceState({ ...window.history.state, top: pageScroller().scrollTop }, '');
    window.history.pushState(null, '', hash);
    pageScroller().scrollTo(0, 0);
  };
  // A part of Profilo, or none for its index: the same form (no question about unsaved edits), only another part of it on screen
  const openProfileTab = (part?: ProfileTab) => {
    setProfileTab(part);
    visit(profileHash(part));
  };
  const showTab = (t: Tab, part?: ProfileTab) => {
    setTabState(t);
    if (t === 'profile') openProfileTab(part);
    else visit(t === 'jobs' ? listHash(list) : t === 'settings' ? subjectHash(subject) : hashOf(t));
  };
  // `then` runs once the tab is shown (at once when it already is); `part`: of Profilo, else its index
  const setTab = (t: Tab, then?: () => void, part?: ProfileTab) => {
    const show = () => {
      showTab(t, part);
      then?.();
    };
    if (t === tab) show();
    else whenSaved(show, ask);
  };
  // A page of the header, never the new profile's form
  const open = (t: Tab) => setTab(t, () => setCreating(false));
  const showList = (l: JobList) => {
    setCreating(false);
    setTabState('jobs');
    setList(l);
    visit(listHash(l));
  };
  const openList = (l: JobList, then?: () => void) => {
    const show = () => {
      showList(l);
      then?.();
    };
    // Already on it, nothing is left behind
    if (tab === 'jobs' && l === list) show();
    else whenSaved(show, ask);
  };
  // A subject of Impostazioni; none: its index
  const openSubject = (id?: SectionId, then?: () => void) => whenSaved(() => {
    setCreating(false);
    setTabState('settings');
    setSubject(id);
    visit(subjectHash(id));
    then?.();
  }, ask);
  // A link to a part of another page. In Impostazioni each has the page to itself; elsewhere: open the page (in Profilo,
  // the part holding that card), then scroll to that section once it is on screen
  const go = (t: Tab, section?: SectionId) => {
    if (t === 'settings') {
      // The button pressed leaves with its page: the focus goes on to the new one, once it is drawn
      openSubject(section, () => requestAnimationFrame(focusPage));
      return;
    }
    setTab(t, section && (() => revealSection(section)), section && profileTabOf(section));
  };
  // Another profile opens the same list, not the posting that was open for this one
  const switchProfile = (id: string) => {
    const { hash } = window.location;
    if (jobFromHash(hash) !== null) window.history.replaceState(window.history.state, '', listHash(listFromHash(hash), null, archiveFromHash(hash)));
    loadProfile(id);
  };
  const setProfileId = (id: string) => {
    if (id !== profileId) whenSaved(() => switchProfile(id), ask);
  };
  // «Indietro», and an address typed by hand
  useEffect(() => {
    const onHash = (e: HashChangeEvent) => {
      const { hash } = window.location;
      const left = new URL(e.oldURL).hash;
      const moved = pageOf(hash) !== pageOf(left);
      const show = () => {
        setCreating(false);
        setTabState(tabFromHash(hash));
        setList(listFromHash(hash));
        setSubject(subjectFromHash(hash));
        setProfileTab(profileTabFromHash(hash));
        const { top } = (window.history.state ?? {}) as { top?: number };
        if (moved && top !== undefined) requestAnimationFrame(() => pageScroller().scrollTo(0, top));
      };
      if (!hasUnsaved() || formOf(hash) === formOf(left)) {
        show();
        return;
      }
      // Edits not saved yet: this page stays while it asks
      window.history.pushState(null, '', left);
      whenSaved(() => {
        show();
        window.history.back();
      }, ask);
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsaved()) e.preventDefault();
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);

  // The other pages come in a file of their own (pages.ts): asked for with the list's data on screen, or at once when
  // the address is one of them. null: it didn't arrive
  const [pages, setPages] = useState<typeof import('./pages.ts') | null>();
  const listFirst = tab === 'jobs' && loading;
  useEffect(() => {
    if (!listFirst && pages === undefined) import('./pages.ts').then(setPages, () => setPages(null));
  }, [listFirst]);
  // «La mia carriera» in another: only it has charts
  const [career, setCareer] = useState<typeof import('./career/CareerPage.tsx') | null>();
  useEffect(() => {
    if (tab === 'career' && career === undefined) import('./career/CareerPage.tsx').then(setCareer, () => setCareer(null));
  }, [tab]);

  // The server was updated while this page was open: its code is older than the server's
  const firstVersion = useRef<string>(undefined);
  if (status && firstVersion.current === undefined) firstVersion.current = status.version;
  const updated = status !== undefined && firstVersion.current !== undefined && status.version !== firstVersion.current;
  // Connection lost for more than a few seconds (a quick reconnect isn't worth a banner)
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (live) {
      setOffline(false);
      return;
    }
    const t = setTimeout(() => setOffline(true), 6000);
    return () => clearTimeout(t);
  }, [live]);

  const profile = profiles?.find((p) => p.id === profileId);
  // Another profile (a new one, one deleted, another picked): Profilo opens again on its index. Only a change of
  // profile moves it, so the effect follows the profile alone
  const profileBefore = useRef(profileId);
  useEffect(() => {
    const next = profileTabAfter(profileBefore.current, profileId, profileTab);
    profileBefore.current = profileId;
    if (next === profileTab) return;
    setProfileTab(next);
    if (profileTabFromHash(window.location.hash)) window.history.replaceState(null, '', profileHash(next));
  }, [profileId]);
  // A profile made, deleted or given to someone else: the person's own may be another
  const profileIds = profiles?.map((p) => p.id).join();
  const idsBefore = useRef(profileIds);
  useEffect(() => {
    if (person && idsBefore.current !== undefined && profileIds !== idsBefore.current) onRefresh?.();
    idsBefore.current = profileIds;
  }, [profileIds]);
  // Places of the postings found so far (archive included, counted by the server), most frequent first:
  // suggestions for the accepted zones. How many postings each excluded word discarded comes with them.
  const seenPlaces = useMemo(() => allPlaces.filter((p) => !REMOTE_PLACE.test(p)), [allPlaces]);
  // Titles of the well-scored postings: search suggestions related to what the radar found
  const goodTitles = useMemo(
    () => matches.filter((m) => m.status === 'scored' && (m.score ?? 0) >= SCORE_OK + 10).map((m) => ({ track: m.track, title: m.title })),
    [matches],
  );
  // «Primi passi» of the profile on screen: the box above the jobs, the guide, and what the header keeps quiet about
  const setupSteps = useOnboarding(profile, status, manage);
  const [stepsHidden, setStepsHidden] = useStepsHidden(profile?.id);
  // Annunci is first drawn with its postings and that box together, or one would push the other down. The box comes
  // with the status, which may be slow or never answer: half a second after the postings the list shows anyway
  const [drawn, setDrawn] = useState(SHOT.static);
  useEffect(() => {
    if (drawn || loading) return;
    const t = setTimeout(() => setDrawn(true), setupSteps ? 0 : 500);
    return () => clearTimeout(t);
  }, [drawn, loading, setupSteps]);
  // The same rule as «Stato»: the live queue first, then the last check of the status. The AI here only if a profile
  // this person sees has no other: one on the AI on the internet waits for nothing (aiNeeded)
  const { setup, healthy } = status ? aiNeeded(status.llm) : { setup: null, healthy: true };
  const ai = status ? aiState(activity?.queue.phase, healthy, setup) : 'ready';
  // The required steps the box above the jobs still shows: the header doesn't say them again (one alarm for one problem)
  const inBox = openRequired(setupSteps);
  // The status icon is amber for a step (the AI to install, every source off). Problems that last ring the bell (#262),
  // a newer version has its own button (#261)
  const trouble = troubleOf({ ai, sourcesOn: status?.sources.some((s) => s.enabled) ?? true, screenshot: SHOT.static, inBox });
  // A step in the status panel opens where it is taken (lib/nav.ts): the AI to install where the box asks for it, the
  // guide's screen; the sources in Impostazioni
  const aiInGuide = inBox.includes('model');
  const openGuide = (step: FirstStepId) => {
    // It takes the place of the list even when that is on screen, maybe with a letter being written
    if (profile) whenSaved(() => {
      showList('inbox');
      setGuide({ profileId: profile.id, step });
    }, ask);
  };
  const openStep = (line: ActivityLine['id']) => {
    const target = statusTarget(line, aiInGuide);
    if ('guide' in target) openGuide(target.guide);
    else if (target.section) go(target.tab, target.section);
    else open(target.tab);
  };
  // A row of the bell: its profile's list (that profile first, edits not saved yet asked about) and its posting, or Stato
  const goFromBell = (to: NotificationGo) => {
    if ('tab' in to) {
      if (to.section) go(to.tab, to.section);
      else open(to.tab);
      return;
    }
    const { view, jobId } = to;
    const posting = jobId ? postingHash(view, jobId) : null;
    if (to.profileId !== profileId) whenSaved(() => {
      switchProfile(to.profileId);
      showList(view);
      if (posting) openFound(posting);
    }, ask);
    else if (posting) openFound(posting);
    else openList(view);
  };
  // A posting found by the header's search. The address does it all (onHash, and JobsView for one its list doesn't show),
  // unsaved edits asked about included
  const openFound = (hash: string) => {
    const show = () => {
      const here = window.location.hash;
      if (hash === here) {
        // Open already; one that opened by itself beside the list may not be, in a window made narrower since
        if (!(window.history.state as { auto?: boolean } | null)?.auto) return;
        window.history.replaceState(null, '', listHash(listFromHash(here), null, archiveFromHash(here)));
      }
      // Where this page was left, for «Indietro»; the new one from its top
      window.history.replaceState({ ...window.history.state, top: pageScroller().scrollTop }, '');
      window.location.hash = hash;
      window.history.replaceState({ top: 0 }, '');
    };
    // The guide is in that list's place
    if (guide && listFromHash(hash) === 'inbox') whenSaved(() => {
      setGuide(undefined);
      show();
    }, ask);
    else show();
  };
  // «Mostra di nuovo i primi passi», at the bottom of every page while the box's optional steps are hidden
  const showSteps = () => {
    setStepsHidden(false);
    openList('inbox', () => pageScroller().scrollTo(0, 0));
  };
  // «Notifiche sul computer», turned on in the bell: its new rows as the system's notifications on this device
  const system = useSystemNotifications(notifications, profiles ?? NO_PROFILES, goFromBell);
  const canShowSteps = stepsHidden && setupSteps !== undefined && onboardingView(setupSteps, false) !== null;
  // What Telegram can do here: «Manda su Telegram» shows on the cards only for a profile that can get messages
  const tgToken = status?.telegram.token ?? false;
  const tgConfigured = status?.telegram.configured ?? false;
  const telegramReach = useMemo(() => ({ token: tgToken, configured: tgConfigured }), [tgToken, tgConfigured]);
  // In the desktop app's window only the box under the header scrolls: the keys of a page reach it from the header too
  useEffect(() => scrollByKeys(), []);
  const noAi = profile !== undefined && (status?.llm.noAi.includes(profile.id) ?? false);
  const now = useMinute();
  const counts = useMemo(() => (profile && matchesFor === profile.id
    ? { inbox: inboxCount(matches, noAi, now), ...tabCounts(matches, profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS, now) } : undefined),
  [matches, matchesFor, profile, noAi, now]);
  // Whose postings, in the header: not for the only profile of who is signed in, whose name is on the account menu
  const namesProfile = profile !== undefined && ((profiles?.length ?? 0) > 1 || !isOwnProfile(profile.name, person));
  const newProfile = () => whenSaved(() => {
    showTab('profile');
    setCreating(true);
  }, ask);
  // «Il mio profilo» and «La mia carriera» in the account menu: theirs, whoever's postings are on screen
  const openMine = (id: string, page: 'profile' | 'career') => {
    if (id === profileId) open(page);
    else whenSaved(() => {
      setCreating(false);
      switchProfile(id);
      showTab(page);
    }, ask);
  };
  // The guide «Primi passi» takes the place of the first list
  const inGuide = guide !== undefined && guide.profileId === profile?.id;
  const onInbox = tab === 'jobs' && list === 'inbox';
  const onList = tab === 'jobs' && profile !== undefined && !(onInbox && inGuide);
  // The browser tab's title names the page on screen (on load, on a click and on a change of address)
  const tabLabel = tab === 'jobs' ? listLabel(list)
    : (tab === 'settings' && settingsIndex(Boolean(person), inAppWindow()).find((e) => e.id === subject)?.label)
      || (tab === 'profile' && PROFILE_TABS.find((t) => t.id === profileTab)?.label) || TAB_LABEL[tab];
  useEffect(() => {
    document.title = pageTitle(tabLabel);
  }, [tabLabel]);

  return (
    <>
      {/* The first stop of the keyboard: past the header and the list's filters */}
      <Button className="skip" onClick={focusPage}>{onList ? "Salta all'elenco" : 'Salta al contenuto'}</Button>
      {/* In the desktop app the header is the window's title bar: it moves the window, apart from its controls */}
      <header className="topbar" data-tauri-drag-region="">
       <Stack direction="row" vAlign="center" columnGap="m" maxWidth="var(--content-w)" className="topbar-inner" data-tauri-drag-region="deep">
        <Stack direction="row" vAlign="center" columnGap="s" className="brand">
          <img className="logo" src="icon.svg" alt="" />
          <Title size="6" lineHeight="s" whiteSpace="nowrap" render={<h1 />}>Job Radar</Title>
        </Stack>
        <MainNav current={creating || isManage(tab) ? null : tab === 'jobs' ? list : 'profile'} counts={counts}
          onOpen={(page) => (page === 'profile' ? open('profile') : openList(page))} />
        {/* What is known last comes first, so the others don't move when it arrives */}
        <Stack direction="row" vAlign="center" columnGap="xs" minWidth="0" className="tools">
          {/* A newer Job Radar is out, for whoever manages it, with or without a profile (#261) */}
          {manage && status && !SHOT.static && <UpdatesButton update={status.update} version={status.version} />}
          {profile && <SearchBox profileId={profile.id} onOpen={openFound} />}
          {namesProfile && <ProfileMenu profiles={profiles!} profileId={profileId} onPick={setProfileId} onNew={inDemo() ? undefined : newProfile} />}
          {!SHOT.static && (
            <StatusButton activity={activity} live={live} setup={setup} trouble={trouble} status={status} now={now} open={manage ? {
              step: openStep, stepName: (line) => statusTargetName(statusTarget(line, aiInGuide)), status: () => open('status'),
            } : undefined} />
          )}
          {/* What happened while away (#262): each person's own, the problems for whoever manages Job Radar */}
          {!SHOT.static && (
            <NotificationsBell list={notifications} profiles={profiles ?? []} manage={manage} onRead={readNotifications} onGo={goFromBell} system={system} />
          )}
          {manage && <ManageLink current={isManage(tab)} inMenu={Boolean(person)} onOpen={() => openSubject()} />}
          {person && onPerson && onSignOut && (
            <AccountMenu person={person} thisComputer={thisComputer} onPerson={onPerson} onSignOut={onSignOut}
              onManage={() => openSubject()} onOwn={(page) => person.profileId && openMine(person.profileId, page)}
              onNewProfile={profile && !namesProfile ? newProfile : undefined} />
          )}
        </Stack>
       </Stack>
       <WindowControls />
      </header>

      {/* What scrolls: the page as a whole in a browser, only this box in the desktop app's window (shell.css) */}
      <div className="scroller">
      <div className={`app${(isManage(tab) || onList || ((tab === 'profile' || tab === 'career') && (profile || !profiles))) && !creating ? ' wide' : ''}`}>

      {error ? (
        <TopNotice tone="bad" role="alert" actions={<Button variant="secondary" onClick={() => void reload()} disabled={loading}>Riprova</Button>}>
          {error}
        </TopNotice>
      ) : offline && profiles ? (
        // The status panel's words, and what to check if it lasts
        <TopNotice tone="news" role="status">{OFFLINE_TEXT}. Se dura, controlla che il computer di Job Radar sia acceso.</TopNotice>
      ) : updated && (
        <TopNotice tone="news" role="status" actions={<Button variant="secondary" onClick={() => window.location.reload()}>Ricarica la pagina</Button>}>
          Job Radar è stato aggiornato alla versione {status?.version}.
        </TopNotice>
      )}

      <TransitContext.Provider value={status?.transit.available ?? false}>
      <TelegramContext.Provider value={telegramReach}>
      <OpenStatoContext.Provider value={() => go('status', 'ai')}>
      <main tabIndex={-1}>
        {/* The guide left for another page (Impostazioni → Telegram, the AI on the internet in Profilo): the way back */}
        {inGuide && !onInbox && (
          <TopNotice tone="news" actions={<Button variant="secondary" onClick={() => openList('inbox')}>Torna ai primi passi</Button>}>
            Stai seguendo i primi passi
          </TopNotice>
        )}
        {!profiles ? (
          loading && <Waiting />
        ) : onList && !creating ? (
          !drawn ? <Waiting /> : (
            <>
              {/* ?static=1 is the screenshot view of the demo: the list only */}
              {!SHOT.static && (
                <GettingStarted steps={setupSteps} go={go} hidden={stepsHidden} onHide={setStepsHidden}
                  onGuide={openGuide} />
              )}
              <JobsView key={profile.id} profile={profile} view={list} matches={matches} loaded={matchesFor === profile.id}
                listVersion={listVersion} onMatch={onMatch} onHold={hold} onChange={patchMatch} onLeave={(leave) => whenSaved(leave, ask)}
                now={now} activity={activity} manage={manage} go={go} noAi={noAi} />
            </>
          )
        ) : tab === 'career' && career && profile && !creating ? (
          <career.CareerPage key={profile.id} profileId={profile.id} go={go} />
        ) : !pages || (tab === 'career' && !career) ? (
          // Not there any more after an update: the page starts again from the new one
          <Loading error={pages === null || career === null ? 'Questa pagina non si è caricata.' : undefined} onRetry={() => window.location.reload()} />
        ) : isManage(tab) && !creating ? (
          // No profile needed: an install with none still sees what doesn't work and how to update (#261)
          <pages.ManageView tab={tab} subject={subject} status={status} statusError={statusError} activity={activity} live={live}
            profile={profile} profilesCount={profiles.length} me={person} go={go} onRefresh={loadStatus} onStatus={() => open('status')} onSubject={openSubject} />
        ) : !profile || creating ? (
          <pages.NewProfile first={!profile} manage={manage} onCancel={profile ? () => setCreating(false) : undefined} onCreated={(p) => {
            switchProfile(p.id);
            setGuide({ profileId: p.id, step: 'cv' });
            showList('inbox');
            void reload();
          }} />
        ) : onInbox && inGuide ? (
          <pages.FirstSteps profile={profile} status={status} manage={manage} steps={setupSteps} step={guide.step} go={go} onRefresh={loadStatus}
            onSaved={patchProfile} onStep={(step) => setGuide({ profileId: profile.id, step })} onClose={() => {
              setGuide(undefined);
              requestAnimationFrame(focusPage);
            }} />
        ) : (
          <pages.ProfilePage key={profile.id} profile={profile} telegramConfigured={status?.telegram.configured ?? false}
            telegramToken={status?.telegram.token}
            telegramNote={status?.telegram.buttonsNote} noAi={noAi} go={go} tasteVersion={tasteVersion} manage={manage}
            tab={profileTab} onTab={openProfileTab} mine={person?.profileId === profile.id} onPhoto={onRefresh}
            seenPlaces={seenPlaces} exclusionCounts={exclusionCounts} languageExclusions={languageExclusions} goodTitles={goodTitles} onSaved={patchProfile}
            onDeleted={() => {
              showTab('jobs');
              void reload();
            }} />
        )}
      </main>
      <ConfirmDialog {...LEAVE} open={leaving !== null} onCancel={() => setLeaving(null)} onConfirm={() => {
        setLeaving(null);
        leaving?.();
      }} />
      </OpenStatoContext.Provider>
      </TelegramContext.Provider>
      </TransitContext.Provider>

      {status && drawn && (
        <Text size="s" tone="muted" align="center" vPadding={['l', 0]} render={<footer />}>
          Job Radar {/^\d/.test(status.version) ? `v${status.version}` : status.version} · Dati delle mappe ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
          {' · '}<a href="licenses.txt" target="_blank" rel="noreferrer">Licenze</a>
          {status.sources.filter((s) => s.enabled && attributionOf(s.id)).map((s) => (
            <span key={s.id}> · <a href={attributionOf(s.id)!.url} target="_blank" rel="noreferrer">{attributionOf(s.id)!.text}</a></span>
          ))}
          {canShowSteps && (
            <Stack hAlign="safe center" vPadding={['m', 0]}><Button size="s" variant="secondary" onClick={showSteps}>Mostra di nuovo i primi passi</Button></Stack>
          )}
        </Text>
      )}
      </div>
      </div>
    </>
  );
}
