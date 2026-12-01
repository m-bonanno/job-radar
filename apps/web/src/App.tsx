import { useState } from 'react';
import { useLiveData } from './hooks/useLiveData.ts';
import { JobsView } from './jobs/JobsView.tsx';
import { ProfileView } from './profile/ProfileView.tsx';
import { StatusView } from './status/StatusView.tsx';

type Tab = 'jobs' | 'profile' | 'status';

export function App() {
  const [tab, setTab] = useState<Tab>('jobs');
  const {
    profiles, profileId, setProfileId, matches, patchMatch, patchProfile,
    status, loadStatus, live, loading, error, reload,
  } = useLiveData();

  const profile = profiles?.find((p) => p.id === profileId);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="logo" src="/icon.svg" alt="" />
          <span className="name">Job Radar</span>
          {status && <span className="version">v{status.version}</span>}
          {profile && profiles && profiles.length > 1 ? (
            <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          ) : (
            profile && <span className="who">per {profile.name}</span>
          )}
        </div>
        <nav className="segmented">
          <button className={tab === 'jobs' ? 'active' : ''} onClick={() => setTab('jobs')}>Annunci</button>
          <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Profilo</button>
          <button className={tab === 'status' ? 'active' : ''} onClick={() => setTab('status')}>
            Stato {status && !status.llm.healthy && <span className="dot bad" />}
          </button>
        </nav>
        <div className={`live ${live ? 'on' : ''}`} title={live ? 'Aggiornamento in tempo reale attivo' : 'Disconnesso'}>
          <span className="dot" /> {live ? 'live' : 'offline'}
          {status && status.pending > 0 && <span className="pending">· {status.pending} da valutare</span>}
        </div>
      </header>

      {error && (
        <div className="banner bad" role="alert">
          <span>Server non raggiungibile ({error}).</span>
          <button onClick={() => void reload()} disabled={loading}>Riprova</button>
        </div>
      )}

      <main>
        {!profiles ? (
          loading && <p className="empty">Caricamento…</p>
        ) : !profile ? (
          <p className="empty">Nessun profilo in <code>private/profiles/</code>.</p>
        ) : tab === 'jobs' ? (
          <JobsView profile={profile} matches={matches} onChange={patchMatch} />
        ) : tab === 'profile' ? (
          <ProfileView key={profile.id} profile={profile} telegramConfigured={status?.telegram.configured ?? false}
            onSaved={patchProfile} />
        ) : (
          <StatusView status={status} onRefresh={loadStatus} />
        )}
      </main>
    </div>
  );
}
