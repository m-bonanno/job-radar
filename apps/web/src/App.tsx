import { attributionOf } from '../../../shared/sources.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SCORE_OK } from '../../../shared/rules.ts';
import { aiState } from '../../../shared/activity.ts';
import { confirmLeave, hasUnsaved } from './lib/dirty.ts';
import { useLiveData } from './hooks/useLiveData.ts';
import { TransitContext } from './lib/transit.ts';
import { JobsView } from './jobs/JobsView.tsx';
import { GettingStarted } from './jobs/GettingStarted.tsx';
import { NewProfile } from './profile/NewProfile.tsx';
import { SettingsView } from './settings/SettingsView.tsx';
import { ProfileView } from './profile/ProfileView.tsx';
import { StatusView } from './status/StatusView.tsx';
import { ActivityStrip } from './components/ActivityStrip.tsx';
import { revealSection } from './lib/reveal.ts';
import { pageTitle } from './lib/a11y.ts';
import type { SectionId } from './lib/sections.ts';
import { readShot } from './lib/shot.ts';

type Tab = 'jobs' | 'profile' | 'settings' | 'status';
const TABS: Tab[] = ['jobs', 'profile', 'settings', 'status'];

const REMOTE_PLACE = /remoto|remote|smart working|italia|italy/i;

/** The section in the address ("#profilo"), so a reload or a bookmark opens it */
const HASH: Record<Tab, string> = { jobs: 'annunci', profile: 'profilo', settings: 'impostazioni', status: 'stato' };
const tabFromHash = (): Tab => TABS.find((t) => `#${HASH[t]}` === window.location.hash) ?? 'jobs';

/** ?static=1: the screenshot view of the demo (lib/shot.ts) */
const SHOT = readShot(window.location.search);

export function App() {
  const [tab, setTabState] = useState<Tab>(tabFromHash);
  const [creating, setCreating] = useState(false);
  const {
    profiles, profileId, setProfileId: switchProfile, matches, matchesFor, seenPlaces: allPlaces, exclusions: exclusionCounts,
    listVersion, patchMatch, onMatch, hold, patchProfile, status, activity, loadStatus, live, loading, error, reload,
  } = useLiveData();

  // Leaving unsaved edits asks first (sections, profiles, closing the page). False: the user stayed
  const setTab = (t: Tab): boolean => {
    if (t === tab) return true;
    if (!confirmLeave()) return false;
    setTabState(t);
    window.history.replaceState(null, '', `#${HASH[t]}`);
    return true;
  };
  // A link to a part of another tab: open it, then scroll to that section once it is on screen
  const go = (t: Tab, section?: SectionId) => {
    if (setTab(t) && section) revealSection(section);
  };
  const setProfileId = (id: string) => {
    if (id !== profileId && confirmLeave()) switchProfile(id);
  };
  useEffect(() => {
    const onHash = () => setTabState(tabFromHash());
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
  // Places of the postings found so far (archive included, counted by the server), most frequent first:
  // suggestions for the accepted zones. How many postings each excluded word discarded comes with them.
  const seenPlaces = useMemo(() => allPlaces.filter((p) => !REMOTE_PLACE.test(p)), [allPlaces]);
  // Titles of the well-scored postings: search suggestions related to what the radar found
  const goodTitles = useMemo(
    () => matches.filter((m) => m.status === 'scored' && (m.score ?? 0) >= SCORE_OK + 10).map((m) => ({ track: m.track, title: m.title })),
    [matches],
  );
  // The same rule as «Stato»: the live queue first, then the last check of the status
  const aiDown = status !== undefined && aiState(activity?.queue.phase, status.llm.healthy) === 'down';
  const problems = status?.problems.length ?? 0;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'jobs', label: 'Annunci' },
    { id: 'profile', label: 'Profilo' },
    { id: 'settings', label: 'Impostazioni' },
    { id: 'status', label: 'Stato' },
  ];
  // The browser tab's title names the section on screen (on load, on a click and on a change of address)
  const tabLabel = tabs.find((t) => t.id === tab)!.label;
  useEffect(() => {
    document.title = pageTitle(tabLabel);
  }, [tabLabel]);

  return (
    <>
      <header className="topbar">
       <div className="topbar-inner">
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
        </div>
        <nav className="nav" aria-label="Sezioni">
          {tabs.map((t) => (
            <button key={t.id} type="button" className="nav-item" aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => { setTab(t.id); setCreating(false); }}>
              {t.label}
              {t.id === 'status' && (aiDown || problems > 0) && !SHOT.static && (
                <span className="dot bad" title={aiDown ? 'AI non raggiungibile' : 'Qualcosa non funziona: vedi Stato'}>
                  <span className="sr-only">: {aiDown ? 'AI non raggiungibile' : 'qualcosa non funziona'}</span>
                </span>
              )}
            </button>
          ))}
        </nav>
        <span className={`live ${live ? 'on' : ''}`} title={live ? 'Aggiornamento in tempo reale attivo' : 'Non connesso al server'}>
          <span className="dot" aria-hidden="true" />
          <span className="sr-only">{live ? 'Aggiornamento in tempo reale attivo' : 'Non connesso al server'}</span>
        </span>
       </div>
       {!SHOT.static && (
         <ActivityStrip activity={activity} live={live} onOpen={() => { setTab('status'); setCreating(false); }} />
       )}
      </header>

      <div className="app">

      {error ? (
        <div className="banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn" onClick={() => void reload()} disabled={loading}>Riprova</button>
        </div>
      ) : offline && profiles ? (
        <div className="banner" role="status">
          <span>Connessione con Job Radar persa: riprovo da solo. Se dura, controlla che il computer sia acceso.</span>
        </div>
      ) : updated && (
        <div className="banner" role="status">
          <span>Job Radar è stato aggiornato alla versione {status?.version}.</span>
          <button type="button" className="btn" onClick={() => window.location.reload()}>Ricarica la pagina</button>
        </div>
      )}

      <TransitContext.Provider value={status?.transit.available ?? false}>
      <main>
        {!profiles ? (
          loading && <p className="empty">Caricamento…</p>
        ) : tab === 'settings' ? (
          <SettingsView lanUrls={status?.lanUrls ?? []} onChanged={() => void loadStatus()} go={go} />
        ) : !profile || creating ? (
          <NewProfile first={!profile} onCancel={profile ? () => setCreating(false) : undefined} onCreated={(p) => {
            setProfileId(p.id);
            setCreating(false);
            setTab('profile');
            void reload();
          }} />
        ) : tab === 'jobs' ? (
          <>
            {/* ?static=1 is the screenshot view of the demo: the list only */}
            {!SHOT.static && <GettingStarted profile={profile} status={status} go={go} />}
            <JobsView key={profile.id} profile={profile} matches={matches} loaded={matchesFor === profile.id} open={SHOT.open}
              listVersion={listVersion} onMatch={onMatch} onHold={hold} onChange={patchMatch} />
          </>
        ) : tab === 'profile' ? (
          <ProfileView key={profile.id} profile={profile} telegramConfigured={status?.telegram.configured ?? false}
            telegramToken={status?.telegram.token ?? false}
            telegramNote={status?.telegram.buttonsNote} go={go}
            seenPlaces={seenPlaces} exclusionCounts={exclusionCounts} goodTitles={goodTitles} onSaved={patchProfile} onNew={() => setCreating(true)}
            onDeleted={() => {
              setTab('jobs');
              void reload();
            }} />
        ) : (
          <StatusView status={status} activity={activity} live={live} profile={profile} profilesCount={profiles?.length ?? 0}
            onRefresh={loadStatus} go={(t) => setTab(t)} />
        )}
      </main>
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
    </>
  );
}
