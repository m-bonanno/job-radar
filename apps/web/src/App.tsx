import { attributionOf } from '../../../shared/sources.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@viraui/react';
import { SCORE_OK } from '../../../shared/rules.ts';
import { aiNeeded, aiState, OFFLINE_TEXT, type ActivityLine } from '../../../shared/activity.ts';
import { hasUnsaved, LEAVE, whenSaved } from './lib/dirty.ts';
import { useLiveData } from './hooks/useLiveData.ts';
import { useOnboarding, useStepsHidden } from './hooks/useOnboarding.ts';
import { onboardingView, openRequired } from './lib/onboarding.ts';
import { TransitContext } from './lib/transit.ts';
import { TelegramContext } from './lib/telegramReach.ts';
import { JobsView, type View as JobsListView } from './jobs/JobsView.tsx';
import { GettingStarted } from './jobs/GettingStarted.tsx';
import { NewProfile } from './profile/NewProfile.tsx';
import { FirstSteps } from './profile/FirstSteps.tsx';
import type { FirstStepId } from './lib/firstSteps.ts';
import { SettingsView } from './settings/SettingsView.tsx';
import { ProfileView } from './profile/ProfileView.tsx';
import { StatusView } from './status/StatusView.tsx';
import { UpdatesButton } from './status/UpdatesButton.tsx';
import { NotificationsBell } from './components/NotificationsBell.tsx';
import { useSystemNotifications } from './hooks/useSystemNotifications.ts';
import type { NotificationGo } from './lib/notifications.ts';
import { ActivityStrip } from './components/ActivityStrip.tsx';
import { WindowControls } from './components/WindowControls.tsx';
import { AccountMenu } from './auth/AccountMenu.tsx';
import type { Person } from './api.ts';
import { canManage, isOwnProfile } from './lib/auth.ts';
import { MainNav, ManageCallout, ManageNav } from './components/SectionNav.tsx';
import { revealSection } from './lib/reveal.ts';
import { pageTitle } from './lib/a11y.ts';
import {
  hashOf, isManage, stripTarget, stripTargetName, TAB_LABEL, tabFromHash, troubleCallout, troubleOf, type ManageTab, type Tab,
} from './lib/nav.ts';
import type { SectionId } from './lib/sections.ts';
import {
  FIRST_PROFILE_TAB, profileHash, profileTabAfter, profileTabFromHash, profileTabOf, type ProfileTab,
} from './lib/profileTabs.ts';
import { readShot } from './lib/shot.ts';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { OpenStatoContext } from './components/Status.tsx';
import { pageScroller, scrollByKeys } from './lib/desktopWindow.ts';

const REMOTE_PLACE = /remoto|remote|smart working|italia|italy/i;

/** ?static=1: the screenshot view of the demo (lib/shot.ts) */
const SHOT = readShot(window.location.search);
/** No profiles yet: the same empty list each time, so the notifications' hook isn't run again for nothing */
const NO_PROFILES: readonly { id: string; name: string }[] = [];

/**
 * The app once in: `person` is who is signed in (AUTH_MODE=household; null without sign-in). Members don't get
 * «Gestione» (Impostazioni, Stato): its address opens Annunci for them. `thisComputer`: the page is open on the
 * computer where Job Radar runs (AuthState), where alone whoever manages it can take their PIN away.
 */
export function App({ person = null, thisComputer = true, onPerson, onSignOut }: {
  person?: Person | null;
  thisComputer?: boolean;
  onPerson?: (p: Person) => void;
  onSignOut?: () => void;
}) {
  const manage = canManage(person);
  const [shownTab, setTabState] = useState<Tab>(() => tabFromHash(window.location.hash));
  // Profilo's own tab ("#profilo/dove"): kept while another page is open, so Profilo opens again where it was
  const [profileTab, setProfileTab] = useState<ProfileTab>(() => profileTabFromHash(window.location.hash) ?? FIRST_PROFILE_TAB);
  const tab: Tab = !manage && isManage(shownTab) ? 'jobs' : shownTab;
  const [creating, setCreating] = useState(false);
  // The guide «Primi passi» after a new profile, in place of the jobs, and the screen it is on (also opened from the
  // box above the jobs, and from the strip for the AI to install)
  const [guide, setGuide] = useState<{ profileId: string; step: FirstStepId }>();
  const {
    profiles, profileId, setProfileId: switchProfile, matches, matchesFor, seenPlaces: allPlaces, exclusions: exclusionCounts,
    languageExclusions,
    listVersion, tasteVersion, patchMatch, onMatch, hold, patchProfile, status, activity, loadStatus, live, loading, error, reload,
    notifications, readNotifications,
  } = useLiveData();
  // A list of Annunci asked by a row of the bell (#262), until the list shows it
  const [jobsView, setJobsView] = useState<JobsListView>();
  const jobsViewShown = useCallback(() => setJobsView(undefined), []);

  // Leaving unsaved edits asks first (sections, profiles) in a dialog of the page, and goes on only on a yes;
  // closing the page asks the browser
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const ask = (leave: () => void) => setLeaving(() => leave);
  const showTab = (t: Tab) => {
    setTabState(t);
    window.history.replaceState(null, '', t === 'profile' ? profileHash(profileTab) : hashOf(t));
  };
  // A tab of Profilo: the same form (no question about unsaved edits), only another part of it on screen
  const openProfileTab = (t: ProfileTab) => {
    setProfileTab(t);
    window.history.replaceState(null, '', profileHash(t));
  };
  // `then` runs once the tab is shown (at once when it already is)
  const setTab = (t: Tab, then?: () => void) => {
    if (t === tab) then?.();
    else {
      whenSaved(() => {
        showTab(t);
        then?.();
      }, ask);
    }
  };
  // A tab of the header (or the strip under it): that page, never the new profile's form
  const open = (t: Tab) => setTab(t, () => setCreating(false));
  // A link to a part of another tab: open it (in Profilo, the tab holding that part), then scroll to that section
  // once it is on screen
  const go = (t: Tab, section?: SectionId) => setTab(t, section ? () => {
    const inProfile = t === 'profile' ? profileTabOf(section) : undefined;
    if (inProfile) openProfileTab(inProfile);
    revealSection(section);
  } : undefined);
  // The page of «Gestione» seen last (however it was reached), where the gear goes back to
  const lastManage = useRef<ManageTab>(undefined);
  useEffect(() => {
    if (isManage(tab)) lastManage.current = tab;
  }, [tab]);
  const setProfileId = (id: string) => {
    if (id !== profileId) whenSaved(() => switchProfile(id), ask);
  };
  useEffect(() => {
    const onHash = () => {
      setTabState(tabFromHash(window.location.hash));
      const inProfile = profileTabFromHash(window.location.hash);
      if (inProfile) setProfileTab(inProfile);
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
  // Another profile (a new one, one deleted, another picked): Profilo opens again on its first tab. Only a change of
  // profile moves it, so the effect follows the profile alone
  const profileBefore = useRef(profileId);
  useEffect(() => {
    const next = profileTabAfter(profileBefore.current, profileId, profileTab);
    profileBefore.current = profileId;
    if (next === profileTab) return;
    setProfileTab(next);
    if (profileTabFromHash(window.location.hash)) window.history.replaceState(null, '', profileHash(next));
  }, [profileId]);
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
  // The mark on «Gestione»: a step (the AI to install, every source off). Problems ring the bell (#262), a newer
  // version has the updates button (#261)
  const trouble = troubleOf({ ai, sourcesOn: status?.sources.some((s) => s.enabled) ?? true, screenshot: SHOT.static, inBox });
  // The gear always opens the page of «Gestione» seen last, Impostazioni the first time; on one of its pages it keeps
  // it, like any tab already open. Its mark is explained at the top of Impostazioni (troubleCallout)
  const openManage = () => open(isManage(tab) ? tab : lastManage.current ?? 'settings');
  const callout = isManage(tab) ? troubleCallout(trouble, tab) : null;
  // The strip opens what its line is about (lib/nav.ts): the AI to install where the box asks for it, the guide's
  // screen; the sources in Impostazioni; anything else in Stato
  const aiInGuide = inBox.includes('model');
  const openGuide = (step: FirstStepId) => {
    if (!profile) return;
    setTab('jobs', () => {
      setCreating(false);
      setGuide({ profileId: profile.id, step });
    });
  };
  const openFromStrip = (line: ActivityLine['id']) => {
    const target = stripTarget(line, aiInGuide);
    if ('guide' in target) openGuide(target.guide);
    else if (target.section) go(target.tab, target.section);
    else open(target.tab);
  };
  // A row of the bell: its profile's list (that profile first, edits not saved yet asked about), or Stato
  const goFromBell = (to: NotificationGo) => {
    if ('tab' in to) {
      if (to.section) go(to.tab, to.section);
      else open(to.tab);
      return;
    }
    const show = () => setTab('jobs', () => {
      setCreating(false);
      setJobsView(to.view);
    });
    if (to.profileId !== profileId) whenSaved(() => {
      switchProfile(to.profileId);
      show();
    }, ask);
    else show();
  };
  // «Mostra di nuovo i primi passi», at the bottom of every page while the box's optional steps are hidden
  const showSteps = () => {
    setStepsHidden(false);
    setTab('jobs', () => {
      setCreating(false);
      pageScroller().scrollTo(0, 0);
    });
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
  // The browser tab's title names the section on screen (on load, on a click and on a change of address)
  const tabLabel = TAB_LABEL[tab];
  useEffect(() => {
    document.title = pageTitle(tabLabel);
  }, [tabLabel]);

  return (
    <>
      {/* In the desktop app the header is the window's title bar: it moves the window, apart from its controls */}
      <header className="topbar" data-tauri-drag-region="">
       <div className="topbar-inner" data-tauri-drag-region="deep">
        <div className="brand">
          <img className="logo" src="/icon.svg" alt="" />
          <h1>Job Radar</h1>
          {/* Whoever manages Job Radar: the version, «Controlla adesso» and «Aggiorna ora», with or without a profile (#261) */}
          {manage && status && !SHOT.static && <UpdatesButton update={status.update} version={status.version} />}
          {/* What happened while away (#262): each person's own, the problems for whoever manages Job Radar */}
          {!SHOT.static && (
            <NotificationsBell list={notifications} profiles={profiles ?? []} manage={manage} onRead={readNotifications} onGo={goFromBell} system={system} />
          )}
          {profile && profiles && profiles.length > 1 ? (
            <select value={profileId} aria-label="Profilo" onChange={(e) => setProfileId(e.target.value)}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : (
            // The signed-in person's own profile: the name once, on the account menu
            profile && !isOwnProfile(profile.name, person) && <span className="who">per {profile.name}</span>
          )}
          {/* In Profilo, next to the profile's name: a profile for someone else (#248), not a part of this one's form.
              Edits not saved yet are asked about first, like leaving the page */}
          {profile && tab === 'profile' && !creating && (
            <Button variant="secondary" className="new-profile" aria-label="Nuovo profilo" onClick={() => whenSaved(() => setCreating(true), ask)}>
              <span aria-hidden="true">+</span><span className="new-profile-text" aria-hidden="true"> Nuovo profilo</span>
            </Button>
          )}
        </div>
        <MainNav tab={tab} trouble={manage ? trouble : null} onOpen={open} onManage={manage ? openManage : undefined} />
        {person && onPerson && onSignOut && <AccountMenu person={person} thisComputer={thisComputer} onPerson={onPerson} onSignOut={onSignOut} />}
       </div>
       <WindowControls />
       {!SHOT.static && (
         <ActivityStrip activity={activity} live={live} setup={setup} manage={manage} onOpen={manage ? openFromStrip : undefined}
           openName={(line) => stripTargetName(stripTarget(line, aiInGuide))} />
       )}
      </header>

      {/* What scrolls: the page as a whole in a browser, only this box in the desktop app's window (shell.css) */}
      <div className="scroller">
      <div className="app">

      {error ? (
        <div className="banner" role="alert">
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void reload()} disabled={loading}>Riprova</Button>
        </div>
      ) : offline && profiles ? (
        // The strip's words, and what to check if it lasts
        <div className="banner info" role="status">
          <span>{OFFLINE_TEXT}. Se dura, controlla che il computer di Job Radar sia acceso.</span>
        </div>
      ) : updated && (
        <div className="banner info" role="status">
          <span>Job Radar è stato aggiornato alla versione {status?.version}.</span>
          <Button variant="secondary" onClick={() => window.location.reload()}>Ricarica la pagina</Button>
        </div>
      )}

      <TransitContext.Provider value={status?.transit.available ?? false}>
      <TelegramContext.Provider value={telegramReach}>
      <OpenStatoContext.Provider value={() => go('status', 'ai')}>
      <main>
        {/* The guide left for another page (Impostazioni → Telegram, the AI on the internet in Profilo): the way back */}
        {guide && guide.profileId === profile?.id && tab !== 'jobs' && (
          <p className="page-note guide-note">
            <span>Stai seguendo i primi passi</span>
            <Button variant="secondary" onClick={() => open('jobs')}>Torna ai primi passi</Button>
          </p>
        )}
        {isManage(tab) && <ManageNav tab={tab} trouble={trouble} onOpen={open} />}
        {callout && (
          <ManageCallout callout={callout} onAction={() => (callout.section ? go(callout.tab, callout.section) : open(callout.tab))} />
        )}
        {!profiles ? (
          loading && <p className="empty">Caricamento…</p>
        ) : tab === 'settings' ? (
          <SettingsView lanUrls={status?.lanUrls ?? []} onChanged={() => void loadStatus()} go={go} me={person} desktop={status?.desktop} />
        ) : tab === 'status' && !creating ? (
          // Stato needs no profile: an install with none still sees what doesn't work and how to update (#261)
          <StatusView status={status} activity={activity} live={live} profile={profile} profilesCount={profiles?.length ?? 0}
            onRefresh={loadStatus} go={go} />
        ) : !profile || creating ? (
          <NewProfile first={!profile} manage={manage} onCancel={profile ? () => setCreating(false) : undefined} onCreated={(p) => {
            switchProfile(p.id);
            setCreating(false);
            setGuide({ profileId: p.id, step: 'cv' });
            showTab('jobs');
            void reload();
          }} />
        ) : tab === 'jobs' && guide?.profileId === profile.id ? (
          <FirstSteps profile={profile} status={status} manage={manage} steps={setupSteps} step={guide.step} go={go}
            onSaved={patchProfile} onStep={(step) => setGuide({ profileId: profile.id, step })} onClose={() => setGuide(undefined)} />
        ) : tab === 'jobs' && !drawn ? (
          <p className="empty">Caricamento…</p>
        ) : tab === 'jobs' ? (
          <>
            {/* ?static=1 is the screenshot view of the demo: the list only */}
            {!SHOT.static && (
              <GettingStarted steps={setupSteps} go={go} hidden={stepsHidden} onHide={setStepsHidden}
                onGuide={(step) => setGuide({ profileId: profile.id, step })} />
            )}
            <JobsView key={profile.id} profile={profile} matches={matches} loaded={matchesFor === profile.id} open={SHOT.open}
              listVersion={listVersion} onMatch={onMatch} onHold={hold} onChange={patchMatch} activity={activity} manage={manage} go={go}
              noAi={status?.llm.noAi.includes(profile.id) ?? false} showView={jobsView} onViewShown={jobsViewShown} />
          </>
        ) : tab === 'profile' ? (
          <ProfileView key={profile.id} profile={profile} telegramConfigured={status?.telegram.configured ?? false}
            telegramToken={status?.telegram.token ?? false}
            telegramNote={status?.telegram.buttonsNote} noAi={status?.llm.noAi.includes(profile.id) ?? false} go={go} tasteVersion={tasteVersion} manage={manage}
            tab={profileTab} onTab={openProfileTab}
            seenPlaces={seenPlaces} exclusionCounts={exclusionCounts} languageExclusions={languageExclusions} goodTitles={goodTitles} onSaved={patchProfile}
            onDeleted={() => {
              showTab('jobs');
              void reload();
            }} />
        ) : null}
      </main>
      {leaving && (
        <ConfirmDialog {...LEAVE} onCancel={() => setLeaving(null)} onConfirm={() => {
          setLeaving(null);
          leaving();
        }} />
      )}
      </OpenStatoContext.Provider>
      </TelegramContext.Provider>
      </TransitContext.Provider>

      {status && drawn && (
        <footer className="app-footer">
          Job Radar {/^\d/.test(status.version) ? `v${status.version}` : status.version} · Dati delle mappe ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
          {' · '}<a href="/licenses.txt" target="_blank" rel="noreferrer">Licenze</a>
          {status.sources.filter((s) => s.enabled && attributionOf(s.id)).map((s) => (
            <span key={s.id}> · <a href={attributionOf(s.id)!.url} target="_blank" rel="noreferrer">{attributionOf(s.id)!.text}</a></span>
          ))}
          {canShowSteps && (
            <span> · <button type="button" className="link" onClick={showSteps}>Mostra di nuovo i primi passi</button></span>
          )}
        </footer>
      )}
      </div>
      </div>
    </>
  );
}
