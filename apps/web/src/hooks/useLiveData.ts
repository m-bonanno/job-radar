import { useCallback, useEffect, useRef, useState } from 'react';
import { onServerEvent } from '../../../../shared/api.ts';
import { api, type Activity, type Match, type MatchList, type NotificationList, type Profile, type Status } from '../api.ts';
import { keyOf, mergeList, upsert } from '../lib/lists.ts';
import { readShot } from '../lib/shot.ts';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const NO_SEEN: Pick<MatchList, 'seenPlaces' | 'exclusions' | 'languageExclusions'> = {
  seenPlaces: [], exclusions: {}, languageExclusions: {},
};

/**
 * Profiles, matches of the selected profile and server status, kept up to date by one
 * EventSource for the whole app lifetime. Single match changes are patched in place,
 * bulk changes and status changes refetch (debounced).
 */
export function useLiveData() {
  const [profiles, setProfiles] = useState<Profile[]>();
  const [profileId, setProfileIdState] = useState<string>();
  const [matches, setMatches] = useState<Match[]>([]);
  /** The profile `matches` belongs to: undefined while a profile's first list is on its way */
  const [matchesFor, setMatchesFor] = useState<string>();
  /** Places and excluded words over every posting of the profile, archive included (for the profile page) */
  const [seen, setSeen] = useState(NO_SEEN);
  /** Bumped by every list that arrives: the archive pages on screen are asked again too */
  const [listVersion, setListVersion] = useState(0);
  /** Bumped when the profile on screen's ratings or what the AI learned from them change («Cosa l'AI ha imparato») */
  const [tasteVersion, setTasteVersion] = useState(0);
  const [status, setStatus] = useState<Status>();
  /** Why the last status didn't come, for the pages that wait for one */
  const [statusError, setStatusError] = useState<string>();
  /** The bell in the header (#262): the person's rows, newest first, and how many are unread */
  const [notifications, setNotifications] = useState<NotificationList>({ items: [], unread: 0 });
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
  // When each match was last changed, here or on the server: a list asked for before is older
  const touched = useRef(new Map<string, number>());
  // Postings opened in this visit (JobsView): kept in the list when the server files them in the archive
  const held = useRef<ReadonlySet<string>>(new Set());
  // The AI queue's phase last known: when a pushed activity changes it (the AI starts, stops or stops
  // answering) the status is asked again, so its AI section agrees with the status icon
  const phase = useRef<Activity['queue']['phase']>(undefined);
  // Lists kept elsewhere (the archive's pages) told of every change to a match of this profile
  const listeners = useRef(new Set<(m: Match) => void>());
  const tell = (m: Match) => {
    for (const fn of listeners.current) fn(m);
  };

  const fetchMatches = useCallback(async () => {
    const id = profileRef.current;
    if (!id) return;
    const seq = ++matchesSeq.current;
    const startedAt = Date.now();
    const res = await api.matches(id);
    if (seq !== matchesSeq.current || id !== profileRef.current) return;
    setMatches((prev) => mergeList(prev, res.matches, startedAt, touched.current, Date.now(), held.current));
    setMatchesFor(id);
    setSeen({ seenPlaces: res.seenPlaces, exclusions: res.exclusions, languageExclusions: res.languageExclusions ?? {} });
    setListVersion((v) => v + 1);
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

  // The desktop app installing a new version (`update` event): once the server is back with it, the page loads again,
  // for the new version's page
  const installing = useRef<string | undefined>(undefined);
  const loadStatus = useCallback(async () => {
    try {
      const s = await api.status();
      if (installing.current !== undefined && s.version !== installing.current) {
        window.location.reload();
        return;
      }
      setStatus(s);
      setStatusError(undefined);
      takeActivity(s.activity);
      phase.current ??= s.activity.queue.phase;
    } catch (err) {
      // The live dot already shows the server as offline: only a page still without a status says it
      setStatusError(errorText(err));
    }
  }, [takeActivity]);

  const loadNotifications = useCallback(async () => {
    try {
      setNotifications(await api.notifications());
    } catch {
      // The live dot already shows the server as offline
    }
  }, []);
  /** Marks rows as read (all of them without ids); the server's answer is the list as it is now */
  const readNotifications = useCallback(async (ids?: number[]) => {
    setNotifications(await api.readNotifications(ids));
  }, []);

  /** Profiles, then the matches of the selected (or first) profile; the status meanwhile: the page is drawn with both */
  const load = useCallback(async () => {
    setLoading(true);
    void loadStatus();
    void loadNotifications();
    try {
      const list = await api.profiles();
      setProfiles(list);
      const id = list.some((p) => p.id === profileRef.current) ? profileRef.current : list[0]?.id;
      if (id !== profileRef.current) setMatches([]); // the deleted one's open posting would stay in this one's list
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
  }, [fetchMatches, loadStatus, loadNotifications]);

  const setProfileId = useCallback(
    (id: string) => {
      profileRef.current = id;
      setProfileIdState(id);
      setMatches([]);
      setMatchesFor(undefined);
      setSeen(NO_SEEN);
      void loadMatches();
    },
    [loadMatches],
  );

  useEffect(() => {
    void load();
    // ?static=1: no live updates (screenshots of the demo: a headless browser waits on an open connection)
    if (readShot(window.location.search).static) {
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
    es.onerror = () => {
      setLive(false);
      // Refused for good (a 401: the session ended), not a server restart the browser retries by itself: any call
      // then brings «Chi sei?» back (api.ts)
      if (es.readyState === EventSource.CLOSED) void api.profiles().catch(() => undefined);
    };
    onServerEvent(es, 'match', (m) => {
      if (!m || m.profileId !== profileRef.current) return;
      touched.current.set(keyOf(m), Date.now());
      setMatches((list) => upsert(list, m));
      tell(m);
    });
    // New matches: reload the list, only when they are for the profile on screen
    onServerEvent(es, 'jobs', (data) => {
      if (data.profileId && data.profileId !== profileRef.current) return;
      debounce('jobs', 800, () => void loadMatches());
    });
    // A profile saved from another page, or a Telegram chat linked to it: the profiles again, the form follows
    onServerEvent(es, 'profile', () => {
      debounce('profiles', 300, () => void api.profiles().then((list) => {
        // The one on screen was deleted elsewhere: another one opens, as on a new visit
        if (profileRef.current && !list.some((p) => p.id === profileRef.current)) return load();
        setProfiles(list);
      }).catch(() => undefined));
    });
    onServerEvent(es, 'taste', (data) => {
      if (data.profileId === profileRef.current) debounce('taste', 500, () => setTasteVersion((v) => v + 1));
    });
    onServerEvent(es, 'activity', (a) => {
      takeActivity(a);
      if (phase.current !== undefined && a.queue.phase !== phase.current) debounce('status', 1000, () => void loadStatus());
      phase.current = a.queue.phase;
    });
    // Sent after every scored job: patch the queue size when given, otherwise refetch (it pings the LLM)
    onServerEvent(es, 'status', (data) => {
      if (typeof data.pending === 'number') {
        const pending = data.pending;
        setStatus((s) => (s ? { ...s, pending } : s));
      } else {
        debounce('status', 1000, () => void loadStatus());
      }
    });

    // The bell's rows changed (#262): a posting counted, a follow-up, a problem, read on another page
    onServerEvent(es, 'notifications', () => debounce('notifications', 500, () => void loadNotifications()));

    // «Aggiorna ora» in the desktop app: how it goes, into Stato's «Aggiornamenti»
    onServerEvent(es, 'update', (install) => {
      setStatus((s) => {
        if (s && install.state === 'installing') installing.current = s.version;
        return s ? { ...s, update: { ...s.update, install } } : s;
      });
    });

    return () => {
      es.close();
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, [load, loadMatches, loadStatus, loadNotifications, takeActivity]);

  /** Replace one match in the list (after a user action) */
  const patchMatch = useCallback((m: Match) => {
    touched.current.set(keyOf(m), Date.now());
    setMatches((list) => upsert(list, m));
    tell(m);
  }, []);

  /** The postings the list on screen holds on to (opened in this visit) */
  const hold = useCallback((jobIds: ReadonlySet<string>) => {
    held.current = jobIds;
  }, []);

  /** Be told of every change to a match of the profile on screen; returns the way to stop */
  const onMatch = useCallback((fn: (m: Match) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const patchProfile = useCallback((p: Profile) => {
    setProfiles((list) => list?.map((x) => (x.id === p.id ? p : x)));
  }, []);

  return {
    profiles, profileId, setProfileId, matches, matchesFor, seenPlaces: seen.seenPlaces, exclusions: seen.exclusions,
    languageExclusions: seen.languageExclusions, listVersion, tasteVersion,
    patchMatch, onMatch, hold, patchProfile, status, statusError, activity, loadStatus, live, loading, error, reload: load,
    notifications, readNotifications,
  };
}
