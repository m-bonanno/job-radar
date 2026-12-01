import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Match, type Profile, type Status } from './api.ts';
import { JobsView } from './JobsView.tsx';
import { ProfileView } from './ProfileView.tsx';
import { StatusView } from './StatusView.tsx';

type Tab = 'jobs' | 'profile' | 'status';

export function App() {
  const [tab, setTab] = useState<Tab>('jobs');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profileId, setProfileId] = useState<string>();
  const [matches, setMatches] = useState<Match[]>([]);
  const [status, setStatus] = useState<Status>();
  const [live, setLive] = useState(false);

  const profile = profiles.find((p) => p.id === profileId);

  const loadProfiles = useCallback(async () => {
    const list = await api.profiles();
    setProfiles(list);
    setProfileId((id) => id ?? list[0]?.id);
  }, []);

  const loadMatches = useCallback(async () => {
    if (profileId) setMatches(await api.matches(profileId));
  }, [profileId]);

  const loadStatus = useCallback(async () => setStatus(await api.status()), []);

  useEffect(() => {
    void loadProfiles();
    void loadStatus();
  }, [loadProfiles, loadStatus]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  // Live updates: single match changes are patched in place, bulk changes refetch (debounced)
  const refetch = useRef<number | undefined>(undefined);
  useEffect(() => {
    const es = new EventSource('/api/events');
    const debounced = (fn: () => void) => {
      window.clearTimeout(refetch.current);
      refetch.current = window.setTimeout(fn, 800);
    };
    es.onopen = () => {
      setLive(true);
      void loadMatches();
      void loadStatus();
    };
    es.onerror = () => setLive(false);
    es.addEventListener('match', (e) => {
      const m = JSON.parse((e as MessageEvent).data) as Match | null;
      if (!m) return;
      setMatches((list) => {
        const i = list.findIndex((x) => x.jobId === m.jobId && x.profileId === m.profileId);
        if (i === -1) return list;
        const next = list.slice();
        next[i] = m;
        return next;
      });
    });
    es.addEventListener('jobs', () => debounced(() => void loadMatches()));
    es.addEventListener('status', () => void loadStatus());
    return () => es.close();
  }, [loadMatches, loadStatus]);

  const onSaved = (p: Profile) => setProfiles((list) => list.map((x) => (x.id === p.id ? p : x)));

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="logo" src="/icon.svg" alt="" />
          <span className="name">Job Radar</span>
          {status && <span className="version">v{status.version}</span>}
          {profile && profiles.length > 1 ? (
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

      <main>
        {!profile ? (
          <p className="empty">Nessun profilo in <code>private/profiles/</code>.</p>
        ) : tab === 'jobs' ? (
          <JobsView profile={profile} matches={matches} onChange={(m) =>
            setMatches((list) => list.map((x) => (x.jobId === m.jobId ? m : x)))} />
        ) : tab === 'profile' ? (
          <ProfileView profile={profile} telegramConfigured={status?.telegram.configured ?? false} onSaved={onSaved} />
        ) : (
          <StatusView status={status} onRefresh={loadStatus} />
        )}
      </main>
    </div>
  );
}
