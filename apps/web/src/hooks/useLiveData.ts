import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Activity, type Match, type Profile, type Status } from '../api.ts';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const keyOf = (m: Match) => `${m.profileId}|${m.jobId}`;

/**
 * The fetched list, reusing the objects that didn't change (their cards don't redraw) and keeping the ones
 * the user changed while the request was on its way (a "Salva" is never undone by an older list).
 */
function mergeList(prev: Match[], next: Match[], startedAt: number, touched: Map<string, number>): Match[] {
  const old = new Map(prev.map((m) => [keyOf(m), m]));
  return next.map((n) => {
    const o = old.get(keyOf(n));
    if (!o) return n;
    if ((touched.get(keyOf(n)) ?? 0) > startedAt) return o;
    return JSON.stringify(o) === JSON.stringify(n) ? o : n;
  });
}

/**
 * Profiles, matches of the selected profile and server status, kept up to date by one
 * EventSource for the whole app lifetime. Single match changes are patched in place,
 * bulk changes and status changes refetch (debounced).
 */
export function useLiveData() {
  const [profiles, setProfiles] = useState<Profile[]>();
  const [profileId, setProfileIdState] = useState<string>();
  const [matches, setMatches] = useState<Match[]>([]);
  const [status, setStatus] = useState<Status>();
  // Background work: pushed by the server as it changes, also part of the status (the newest one wins)
  const [activity, setActivity] = useState<Activity>();
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  // Current profile for callbacks that outlive a render (EventSource handlers)
  const profileRef = useRef<string | undefined>(undefined);
  // Only the latest matches request may write the list (no stale responses)
  const matchesSeq = useRef(0);
  const failed = useRef(false);
  // When each match was last changed by the user here
  const touched = useRef(new Map<string, number>());

  const fetchMatches = useCallback(async () => {
    const id = profileRef.current;
    if (!id) return;
    const seq = ++matchesSeq.current;
    const startedAt = Date.now();
    const list = await api.matches(id);
    if (seq === matchesSeq.current && id === profileRef.current) setMatches((prev) => mergeList(prev, list, startedAt, touched.current));
  }, []);

  const loadMatches = useCallback(async () => {
    try {
      await fetchMatches();
      setError(undefined);
    } catch (err) {
      setError(errorText(err));
    }
  }, [fetchMatches]);

  const takeActivity = useCallback((a: Activity | undefined) => {
    if (a) setActivity((prev) => (!prev || a.at >= prev.at ? a : prev));
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const s = await api.status();
      setStatus(s);
      takeActivity(s.activity);
    } catch {
      // The live dot already shows the server as offline
    }
  }, [takeActivity]);

  /** Profiles, then the matches of the selected (or first) profile, then the status */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.profiles();
      setProfiles(list);
      const id = list.some((p) => p.id === profileRef.current) ? profileRef.current : list[0]?.id;
      profileRef.current = id;
      setProfileIdState(id);
      await fetchMatches();
      setError(undefined);
      failed.current = false;
    } catch (err) {
      setError(errorText(err));
      failed.current = true;
    } finally {
      setLoading(false);
    }
    void loadStatus();
  }, [fetchMatches, loadStatus]);

  const setProfileId = useCallback(
    (id: string) => {
      profileRef.current = id;
      setProfileIdState(id);
      setMatches([]);
      void loadMatches();
    },
    [loadMatches],
  );

  useEffect(() => {
    void load();
    // ?static=1: no live updates (screenshots of the demo: a headless browser waits on an open connection)
    if (new URLSearchParams(window.location.search).has('static')) {
      setLive(true);
      return;
    }
    const es = new EventSource('/api/events');
    const timers = new Map<string, number>();
    const debounce = (key: string, ms: number, fn: () => void) => {
      window.clearTimeout(timers.get(key));
      timers.set(key, window.setTimeout(fn, ms));
    };
    let opened = false;

    es.onopen = () => {
      setLive(true);
      // The first open follows the initial load; later ones are reconnects that may have missed events
      if (opened || failed.current) void load();
      opened = true;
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
    // New matches: reload the list, only when they are for the profile on screen
    es.addEventListener('jobs', (e) => {
      const data = JSON.parse((e as MessageEvent).data || '{}') as { profileId?: string };
      if (data.profileId && data.profileId !== profileRef.current) return;
      debounce('jobs', 800, () => void loadMatches());
    });
    es.addEventListener('activity', (e) => takeActivity(JSON.parse((e as MessageEvent).data) as Activity));
    // Sent after every scored job: patch the queue size when given, otherwise refetch (it pings the LLM)
    es.addEventListener('status', (e) => {
      const data = JSON.parse((e as MessageEvent).data || '{}') as { pending?: number };
      if (typeof data.pending === 'number') {
        const pending = data.pending;
        setStatus((s) => (s ? { ...s, pending } : s));
      } else {
        debounce('status', 1000, () => void loadStatus());
      }
    });

    return () => {
      es.close();
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, [load, loadMatches, loadStatus, takeActivity]);

  /** Replace one match in the list (after a user action) */
  const patchMatch = useCallback((m: Match) => {
    touched.current.set(keyOf(m), Date.now());
    setMatches((list) => list.map((x) => (x.jobId === m.jobId && x.profileId === m.profileId ? m : x)));
  }, []);

  const patchProfile = useCallback((p: Profile) => {
    setProfiles((list) => list?.map((x) => (x.id === p.id ? p : x)));
  }, []);

  return {
    profiles, profileId, setProfileId, matches, patchMatch, patchProfile,
    status, activity, loadStatus, live, loading, error, reload: load,
  };
}
