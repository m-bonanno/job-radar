import { attributionOf } from '../../../shared/sources.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SCORE_OK } from '../../../shared/rules.ts';
import { aiState, type ActivityLine } from '../../../shared/activity.ts';
import { hasUnsaved, LEAVE, whenSaved } from './lib/dirty.ts';
import { useLiveData } from './hooks/useLiveData.ts';
import { TransitContext } from './lib/transit.ts';
import { TelegramContext } from './lib/telegramReach.ts';
import { JobsView } from './jobs/JobsView.tsx';
import { GettingStarted } from './jobs/GettingStarted.tsx';
import { NewProfile } from './profile/NewProfile.tsx';
import { FirstSteps } from './profile/FirstSteps.tsx';
import type { FirstStepId } from './lib/firstSteps.ts';
import { SettingsView } from './settings/SettingsView.tsx';
import { ProfileView } from './profile/ProfileView.tsx';
import { StatusView } from './status/StatusView.tsx';
import { ActivityStrip } from './components/ActivityStrip.tsx';
import { WindowControls } from './components/WindowControls.tsx';
import { AccountMenu } from './auth/AccountMenu.tsx';
import type { Person } from './api.ts';
import { canManage } from './lib/auth.ts';
import { MainNav, ManageNav } from './components/SectionNav.tsx';
import { revealSection } from './lib/reveal.ts';
import { pageTitle } from './lib/a11y.ts';
import { hashOf, isManage, manageTarget, TAB_LABEL, tabFromHash, troubleOf, type ManageTab, type Tab } from './lib/nav.ts';
import type { SectionId } from './lib/sections.ts';
import {
  FIRST_PROFILE_TAB, profileHash, profileTabAfter, profileTabFromHash, profileTabOf, type ProfileTab,
} from './lib/profileTabs.ts';
import { readShot } from './lib/shot.ts';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { newerVersion } from './lib/updates.ts';
import { scrollByKeys } from './lib/desktopWindow.ts';

const REMOTE_PLACE = /remoto|remote|smart working|italia|italy/i;

/** ?static=1: the screenshot view of the demo (lib/shot.ts) */
const SHOT = readShot(window.location.search);

/**
 * The app once in: `person` is who is signed in (AUTH_MODE=household; null without sign-in). Members don't get
 * «Gestione» (Impostazioni, Stato): its address opens Annunci for them.
 */
export function App({ person = null, onPerson, onSignOut }: {
  person?: Person | null;
  onPerson?: (p: Person) => void;
  onSignOut?: () => void;
}) {
  const manage = canManage(person);
  const [shownTab, setTabState] = useState<Tab>(() => tabFromHash(window.location.hash));
  // Profilo's own tab ("#profilo/dove"): kept while another page is open, so Profilo opens again where it was
  const [profileTab, setProfileTab] = useState<ProfileTab>(() => profileTabFromHash(window.location.hash) ?? FIRST_PROFILE_TAB);
  const tab: Tab = !manage && isManage(shownTab) ? 'jobs' : shownTab;
  const [creating, setCreating] = useState(false);
  // «Primi passi» after a new profile, in place of the jobs, and the screen it is on (also opened from «Per iniziare»)
  const [guide, setGuide] = useState<{ profileId: string; step: FirstStepId }>();
  const {
    profiles, profileId, setProfileId: switchProfile, matches, matchesFor, seenPlaces: allPlaces, exclusions: exclusionCounts,
    listVersion, tasteVersion, patchMatch, onMatch, hold, patchProfile, status, activity, loadStatus, live, loading, error, reload,
  } = useLiveData();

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
  // The same rule as «Stato»: the live queue first, then the last check of the status
  const setup = status?.llm.setup ?? null;
  const ai = status ? aiState(activity?.queue.phase, status.llm.healthy, setup) : 'ready';
  // The dot on «Gestione»: red for a problem, amber for a step (the AI to install, every source off)
  const trouble = troubleOf(ai, status?.problems.length ?? 0, status?.sources.some((s) => s.enabled) ?? true, SHOT.static,
    status ? newerVersion(status.update) !== null : false);
  // On one of its pages the gear keeps it, like any tab already open
  const openManage = () => {
    if (isManage(tab)) return open(tab);
    const target = manageTarget(trouble, lastManage.current);
    if (target.section) go(target.tab, target.section);
    else open(target.tab);
  };
  // The strip opens what its line is about: a step to take where it is taken, anything else in Stato
  const openFromStrip = (line: ActivityLine['id']) => {
    if (line === 'setup') go('settings', 'modello');
    else if (line === 'nosource') go('settings', 'fonti');
    else open('status');
  };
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
          {profile && profiles && profiles.length > 1 ? (
            <select value={profileId} aria-label="Profilo" onChange={(e) => setProfileId(e.target.value)}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : (
            profile && <span className="who">per {profile.name}</span>
          )}
          {/* In Profilo, next to the profile's name: a profile for someone else (#248), not a part of this one's form.
              Edits not saved yet are asked about first, like leaving the page */}
          {profile && tab === 'profile' && !creating && (
            <button type="button" className="new-profile" aria-label="Nuovo profilo" onClick={() => whenSaved(() => setCreating(true), ask)}>
              <span aria-hidden="true">+</span><span className="new-profile-text" aria-hidden="true"> Nuovo profilo</span>
            </button>
          )}
        </div>
        <MainNav tab={tab} trouble={manage ? trouble : null} onOpen={open} onManage={manage ? openManage : undefined} />
        {person && onPerson && onSignOut && <AccountMenu person={person} onPerson={onPerson} onSignOut={onSignOut} />}
       </div>
       <WindowControls />
       {!SHOT.static && <ActivityStrip activity={activity} live={live} setup={setup} onOpen={manage ? openFromStrip : undefined} />}
      </header>

      {/* What scrolls: the page as a whole in a browser, only this box in the desktop app's window (app.css) */}
      <div className="scroller">
      <div className="app">

      {error ? (
        <div className="banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn" onClick={() => void reload()} disabled={loading}>Riprova</button>
        </div>
      ) : offline && profiles ? (
        <div className="banner info" role="status">
          <span>Connessione con Job Radar persa: riprovo da solo. Se dura, controlla che il computer sia acceso.</span>
        </div>
      ) : updated && (
        <div className="banner info" role="status">
          <span>Job Radar è stato aggiornato alla versione {status?.version}.</span>
          <button type="button" className="btn" onClick={() => window.location.reload()}>Ricarica la pagina</button>
        </div>
      )}

      <TransitContext.Provider value={status?.transit.available ?? false}>
      <TelegramContext.Provider value={telegramReach}>
      <main>
        {isManage(tab) && <ManageNav tab={tab} trouble={trouble} onOpen={open} />}
        {!profiles ? (
          loading && <p className="empty">Caricamento…</p>
        ) : tab === 'settings' ? (
          <SettingsView lanUrls={status?.lanUrls ?? []} onChanged={() => void loadStatus()} go={go} me={person} desktop={status?.desktop} />
        ) : !profile || creating ? (
          <NewProfile first={!profile} manage={manage} onCancel={profile ? () => setCreating(false) : undefined} onCreated={(p) => {
            switchProfile(p.id);
            setCreating(false);
            setGuide({ profileId: p.id, step: 'cv' });
            showTab('jobs');
            void reload();
          }} />
        ) : tab === 'jobs' && guide?.profileId === profile.id ? (
          <FirstSteps profile={profile} status={status} manage={manage} step={guide.step} go={go} onSaved={patchProfile}
            onStep={(step) => setGuide({ profileId: profile.id, step })} onClose={() => setGuide(undefined)} />
        ) : tab === 'jobs' ? (
          <>
            {/* ?static=1 is the screenshot view of the demo: the list only */}
            {!SHOT.static && (
              <GettingStarted profile={profile} status={status} go={go} manage={manage}
                onGuide={(step) => setGuide({ profileId: profile.id, step })} />
            )}
            <JobsView key={profile.id} profile={profile} matches={matches} loaded={matchesFor === profile.id} open={SHOT.open}
              listVersion={listVersion} onMatch={onMatch} onHold={hold} onChange={patchMatch} activity={activity} manage={manage} go={go}
              noAi={status?.llm.noAi.includes(profile.id) ?? false} />
          </>
        ) : tab === 'profile' ? (
          <ProfileView key={profile.id} profile={profile} telegramConfigured={status?.telegram.configured ?? false}
            telegramToken={status?.telegram.token ?? false}
            telegramNote={status?.telegram.buttonsNote} noAi={status?.llm.noAi.includes(profile.id) ?? false} go={go} tasteVersion={tasteVersion} manage={manage}
            tab={profileTab} onTab={openProfileTab}
            seenPlaces={seenPlaces} exclusionCounts={exclusionCounts} goodTitles={goodTitles} onSaved={patchProfile}
            onDeleted={() => {
              showTab('jobs');
              void reload();
            }} />
        ) : (
          <StatusView status={status} activity={activity} live={live} profile={profile} profilesCount={profiles?.length ?? 0}
            onRefresh={loadStatus} go={go} />
        )}
      </main>
      {leaving && (
        <ConfirmDialog {...LEAVE} onCancel={() => setLeaving(null)} onConfirm={() => {
          setLeaving(null);
          leaving();
        }} />
      )}
      </TelegramContext.Provider>
      </TransitContext.Provider>

      {status && (
        <footer className="app-footer">
          Job Radar {/^\d/.test(status.version) ? `v${status.version}` : status.version} · Dati delle mappe ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
          {' · '}<a href="/licenses.txt" target="_blank" rel="noreferrer">Licenze</a>
          {status.sources.filter((s) => s.enabled && attributionOf(s.id)).map((s) => (
            <span key={s.id}> · <a href={attributionOf(s.id)!.url} target="_blank" rel="noreferrer">{attributionOf(s.id)!.text}</a></span>
          ))}
        </footer>
      )}
      </div>
      </div>
    </>
  );
}
