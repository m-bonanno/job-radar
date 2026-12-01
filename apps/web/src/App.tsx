import { useMemo, useState } from 'react';
import { useLiveData } from './hooks/useLiveData.ts';
import { placeOf } from './lib/matches.ts';
import { TransitContext } from './lib/transit.ts';
import { JobsView } from './jobs/JobsView.tsx';
import { GettingStarted } from './jobs/GettingStarted.tsx';
import { NewProfile } from './profile/NewProfile.tsx';
import { SettingsView } from './settings/SettingsView.tsx';
import { ProfileView } from './profile/ProfileView.tsx';
import { StatusView } from './status/StatusView.tsx';

type Tab = 'jobs' | 'profile' | 'settings' | 'status';

const REMOTE_PLACE = /remoto|remote|smart working|italia|italy/i;

export function App() {
  const [tab, setTab] = useState<Tab>('jobs');
  const [creating, setCreating] = useState(false);
  const {
    profiles, profileId, setProfileId, matches, patchMatch, patchProfile,
    status, loadStatus, live, loading, error, reload,
  } = useLiveData();

  const profile = profiles?.find((p) => p.id === profileId);
  const sent = useMemo(() => matches.filter((m) => m.notifiedAt).length, [matches]);
  // Places of the postings found so far, most frequent first: suggestions for the accepted zones
  const seenPlaces = useMemo(() => {
    const count = new Map<string, number>();
    for (const m of matches) {
      const place = placeOf(m);
      if (m.location && !REMOTE_PLACE.test(place)) count.set(place, (count.get(place) ?? 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  }, [matches]);
  // How many postings each excluded word discarded ("Escluso: contiene \"provvigion\"")
  const exclusionCounts = useMemo(() => {
    const count: Record<string, number> = {};
    for (const m of matches) {
      const word = /^Escluso: contiene "(.+)"$/.exec(m.filterReason ?? '')?.[1]?.toLowerCase();
      if (word) count[word] = (count[word] ?? 0) + 1;
    }
    return count;
  }, [matches]);
  // Titles of the well-scored postings: search suggestions related to what the radar found
  const goodTitles = useMemo(
    () => matches.filter((m) => m.status === 'scored' && (m.score ?? 0) >= 60).map((m) => ({ track: m.track, title: m.title })),
    [matches],
  );
  const aiDown = status !== undefined && !status.llm.healthy;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'jobs', label: 'Annunci' },
    { id: 'profile', label: 'Profilo' },
    { id: 'settings', label: 'Impostazioni' },
    { id: 'status', label: 'Stato' },
  ];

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
              {t.id === 'status' && aiDown && (
                <span className="dot bad" title="AI non raggiungibile"><span className="sr-only">: AI non raggiungibile</span></span>
              )}
            </button>
          ))}
        </nav>
        <span className={`live ${live ? 'on' : ''}`} title={live ? 'Aggiornamento in tempo reale attivo' : 'Non connesso al server'}>
          <span className="dot" aria-hidden="true" />
          <span className="sr-only">{live ? 'Aggiornamento in tempo reale attivo' : 'Non connesso al server'}</span>
        </span>
       </div>
      </header>

      <div className="app">

      {error && (
        <div className="banner" role="alert">
          <span>Il server non risponde ({error}).</span>
          <button type="button" className="btn" onClick={() => void reload()} disabled={loading}>Riprova</button>
        </div>
      )}

      <TransitContext.Provider value={status?.transit.available ?? false}>
      <main>
        {!profiles ? (
          loading && <p className="empty">Caricamento…</p>
        ) : tab === 'settings' ? (
          <SettingsView onChanged={() => void loadStatus()} />
        ) : !profile || creating ? (
          <NewProfile first={!profile} onCancel={profile ? () => setCreating(false) : undefined} onCreated={(p) => {
            setProfileId(p.id);
            setCreating(false);
            setTab('profile');
            void reload();
          }} />
        ) : tab === 'jobs' ? (
          <>
            <GettingStarted profile={profile} status={status} go={setTab} />
            <JobsView key={profile.id} profile={profile} matches={matches} onChange={patchMatch} />
          </>
        ) : tab === 'profile' ? (
          <ProfileView key={profile.id} profile={profile} telegramConfigured={status?.telegram.configured ?? false}
            telegramNote={status?.telegram.buttonsNote}
            seenPlaces={seenPlaces} exclusionCounts={exclusionCounts} goodTitles={goodTitles} onSaved={patchProfile} onNew={() => setCreating(true)}
            onDeleted={() => {
              setTab('jobs');
              void reload();
            }} />
        ) : (
          <StatusView status={status} sent={sent} onRefresh={loadStatus} />
        )}
      </main>
      </TransitContext.Provider>

      {status && <footer className="app-footer">Job Radar v{status.version}</footer>}
      </div>
    </>
  );
}
