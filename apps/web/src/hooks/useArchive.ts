import { useCallback, useEffect, useRef, useState } from 'react';
import { ARCHIVE_BUCKETS, type WorkFilters } from '../../../../shared/rules.ts';
import { api, type ArchiveBucket, type ArchivePage, type ListSort, type Match, type QuickFilter } from '../api.ts';
import { keyOf, reuse } from '../lib/lists.ts';
import { bucket } from '../lib/matches.ts';

/** Jobs asked at a time ("Mostra altri") */
export const ARCHIVE_PAGE = 50;

/** With «Come si lavora», «Paese» and «Lingue» (#223) */
export interface ArchiveFilters extends WorkFilters {
  bucket: ArchiveBucket;
  sort: ListSort;
  track: string;
  place: string;
  maxKm: number;
  query: string;
  quick: readonly QuickFilter[];
}

interface Pages extends ArchivePage {
  /** The list and filters these pages are for */
  bucket: ArchiveBucket;
  key: string;
}

/** The jobs of the pages still in their list (one the user just hid or put back has left it) */
const stillIn = (p: Pages) => p.matches.filter((m) => bucket(m) === p.bucket);

/**
 * An archive list, asked to the server 50 jobs at a time with the list's filters and order: it can hold
 * thousands of jobs. The pages on screen are asked again whenever the main list is (new jobs, a reconnect);
 * a job changed here or on the server is replaced in place, and the counts follow a moment later.
 * `filters` null: the archive isn't on screen, nothing is asked.
 */
export function useArchive(
  profileId: string,
  filters: ArchiveFilters | null,
  listVersion: number,
  onMatch: (fn: (m: Match) => void) => () => void,
) {
  const [pages, setPages] = useState<Pages>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retries, setRetries] = useState(0);
  const latest = useRef(pages);
  useEffect(() => {
    latest.current = pages;
  });
  // Every new first page starts a generation: answers to an older one are dropped
  const generation = useRef(0);

  // A zone that isn't in this list (anymore) no longer filters anything, as in the other lists
  const known = pages && filters && pages.bucket === filters.bucket ? pages.places : null;
  const place = filters && known && filters.place !== 'all' && !known.some(([p]) => p === filters.place) ? 'all' : (filters?.place ?? 'all');
  const query = filters && { ...filters, place };
  const key = query && JSON.stringify(query);

  useEffect(() => {
    if (!query || !key) return;
    const gen = ++generation.current;
    const prev = latest.current;
    const same = prev?.key === key;
    // New words in the search box: wait for a pause in the typing. The same filters: the pages on screen again.
    const delay = prev && prev.bucket === query.bucket && !same ? 300 : 0;
    const limit = same ? Math.max(ARCHIVE_PAGE, stillIn(prev).length) : ARCHIVE_PAGE;
    const timer = window.setTimeout(() => {
      api.archive(profileId, { ...query, offset: 0, limit })
        .then((page) => {
          if (gen !== generation.current) return;
          setFailed(false);
          setPages((p) => ({ ...page, bucket: query.bucket, key, matches: same && p ? reuse(p.matches, page.matches) : page.matches }));
        })
        .catch(() => {
          if (gen === generation.current) setFailed(true);
        });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [profileId, key, listVersion, retries]); // `key` stands for `query`

  // Changes to single jobs: replaced in place; the counts are asked again a moment later (once for a burst)
  useEffect(() => {
    if (!query || !key) return;
    let timer: number | undefined;
    const off = onMatch((m) => {
      const shown = latest.current?.matches.some((x) => keyOf(x) === keyOf(m)) ?? false;
      if (shown) {
        setPages((p) => p && { ...p, matches: p.matches.map((x) => (keyOf(x) === keyOf(m) ? m : x)) });
      }
      // A job scored into "Da vedere" doesn't change the archive
      const b = bucket(m);
      if (!shown && !(ARCHIVE_BUCKETS as readonly string[]).includes(b)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const gen = generation.current;
        api.archive(profileId, { ...query, offset: 0, limit: 0 })
          .then((page) => {
            if (gen !== generation.current) return;
            setPages((p) => p && p.key === key
              ? { ...p, total: page.total, quickCounts: page.quickCounts, counts: page.counts, places: page.places }
              : p);
          })
          .catch(() => {
            // the next change or list asks again
          });
      }, 1000);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [profileId, key, onMatch]);

  /** The next page, after the jobs still in the list */
  const more = useCallback(() => {
    const p = latest.current;
    if (!query || !p || p.key !== key) return;
    const gen = generation.current;
    setBusy(true);
    api.archive(profileId, { ...query, offset: stillIn(p).length, limit: ARCHIVE_PAGE })
      .then((page) => {
        if (gen !== generation.current) return;
        setPages((x) => {
          if (!x || x.key !== p.key) return x;
          const have = new Set(x.matches.map(keyOf));
          return { ...x, ...page, matches: [...x.matches, ...page.matches.filter((m) => !have.has(keyOf(m)))] };
        });
      })
      .catch(() => {
        if (gen === generation.current) setFailed(true);
      })
      .finally(() => setBusy(false));
  }, [profileId, key]);

  const current = pages && query && pages.bucket === query.bucket ? pages : undefined;
  return {
    /** The jobs of the pages loaded, in the server's order (some may have just left the list) */
    matches: current?.matches ?? [],
    /** Jobs in the list with these filters, all pages */
    total: current?.total ?? 0,
    /** How many of them each quick filter keeps, once known */
    quickCounts: current?.quickCounts,
    /** Jobs in each archive list, once known */
    counts: pages?.counts,
    places: known ?? [],
    /** The zone filter in effect */
    place,
    /** The list's first page is on its way */
    loading: Boolean(query) && !current && !failed,
    /** The pages are for the filters in use: false while the ones for new filters are on their way */
    upToDate: current !== undefined && current.key === key,
    failed,
    /** A next page is on its way */
    busy,
    more,
    retry: () => {
      setFailed(false);
      setRetries((n) => n + 1);
    },
  };
}
