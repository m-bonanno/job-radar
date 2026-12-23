import { useEffect, useMemo, useRef, useState } from 'react';
import { ANY_WORK, ARCHIVE_BUCKETS } from '../../../../shared/rules.ts';
import { api, type ArchiveBucket, type Match } from '../api.ts';
import { MORE, ownHits, searchLabel, SHOWN, type SearchGroup, type SearchList } from '../lib/search.ts';

/** A pause in the typing before the archive is asked */
const PAUSE_MS = 300;

/**
 * What the header's search finds (#336), as groups with something in them: the page's own lists at once, the archive's
 * when the server answers. `words` ready to look for (searchWords), '' for none.
 */
export function useSearch(profileId: string, matches: readonly Match[], words: string, now: number) {
  const [archive, setArchive] = useState<{ key: string; groups: SearchGroup[] }>();
  const [failed, setFailed] = useState(false);
  const [retries, setRetries] = useState(0);
  // Lists with all theirs shown, for these words only
  const [open, setOpen] = useState<{ key: string; ids: readonly SearchList[] }>({ key: '', ids: [] });
  // Answers to older words are dropped
  const generation = useRef(0);
  const key = words && JSON.stringify([profileId, words]);
  const opened = open.key === key ? open.ids : [];

  const ask = (bucket: ArchiveBucket, limit: number): Promise<SearchGroup> =>
    api.archive(profileId, { bucket, sort: 'recent', track: 'all', place: 'all', maxKm: 0, ...ANY_WORK, query: words, quick: [], offset: 0, limit })
      .then((page) => ({ id: bucket, label: searchLabel(bucket), list: page.matches, total: page.total }));

  useEffect(() => {
    const gen = ++generation.current;
    setFailed(false);
    if (!key) return;
    const timer = window.setTimeout(() => {
      Promise.all(ARCHIVE_BUCKETS.map((b) => ask(b, SHOWN)))
        .then((groups) => {
          if (gen === generation.current) setArchive({ key, groups });
        })
        .catch(() => {
          if (gen === generation.current) setFailed(true);
        });
    }, PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [key, retries]); // `key` stands for the profile and the words

  const own = useMemo(() => ownHits(matches, words, now), [matches, words, now]);
  const theirs = archive?.key === key ? archive.groups : [];
  const groups = [...own, ...theirs].filter((g) => g.total > 0)
    .map((g) => ({ ...g, list: g.list.slice(0, opened.includes(g.id) ? MORE : SHOWN) }));

  return {
    groups,
    total: groups.reduce((n, g) => n + g.total, 0),
    /** The archive hasn't answered yet */
    waiting: Boolean(key) && archive?.key !== key && !failed,
    failed,
    retry: () => setRetries((n) => n + 1),
    /** «Mostra altri»: up to MORE of a list */
    more: (id: SearchList) => {
      const show = () => setOpen((o) => ({ key, ids: o.key === key ? [...o.ids, id] : [id] }));
      const bucket = ARCHIVE_BUCKETS.find((b) => b === id);
      if (!bucket) return show();
      const gen = generation.current;
      ask(bucket, MORE)
        .then((group) => {
          if (gen !== generation.current) return;
          setArchive((a) => a && { ...a, groups: a.groups.map((g) => (g.id === id ? group : g)) });
          show();
        })
        .catch(() => {
          if (gen === generation.current) setFailed(true);
        });
    },
  };
}
