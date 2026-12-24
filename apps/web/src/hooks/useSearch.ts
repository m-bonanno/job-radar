import { useEffect, useRef, useState } from 'react';
import { ANY_WORK, BUCKETS } from '../../../../shared/rules.ts';
import { api, type Bucket } from '../api.ts';
import { MORE, searchLabel, SHOWN, type SearchGroup } from '../lib/search.ts';

/** A pause in the typing before the server is asked */
const PAUSE_MS = 300;

const NOTHING: { words: string; groups: SearchGroup[] } = { words: '', groups: [] };

/**
 * What the header's search finds (#336), as groups with something in them. `words` ready to look for (searchWords), ''
 * for none. While the server answers the last ones found stay, so the list doesn't blink at each letter
 */
export function useSearch(profileId: string, words: string) {
  const [answer, setAnswer] = useState(NOTHING);
  const [failed, setFailed] = useState(false);
  const [retries, setRetries] = useState(0);
  // Answers to older words are dropped
  const generation = useRef(0);

  const ask = (bucket: Bucket, limit: number): Promise<SearchGroup> =>
    api.archive(profileId, { bucket, sort: 'recent', track: 'all', place: 'all', maxKm: 0, ...ANY_WORK, query: words, quick: [], offset: 0, limit })
      .then((page) => ({ id: bucket, label: searchLabel(bucket), list: page.matches, total: page.total }));

  useEffect(() => {
    const gen = ++generation.current;
    setFailed(false);
    if (!words) {
      setAnswer(NOTHING);
      return;
    }
    const timer = window.setTimeout(() => {
      Promise.all(BUCKETS.map((b) => ask(b, SHOWN)))
        .then((groups) => {
          if (gen === generation.current) setAnswer({ words, groups: groups.filter((g) => g.total > 0) });
        })
        .catch(() => {
          if (gen === generation.current) setFailed(true);
        });
    }, PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [profileId, words, retries]);

  const groups = words && !failed ? answer.groups : [];
  return {
    groups,
    /** The words they were found for */
    foundFor: answer.words,
    total: groups.reduce((n, g) => n + g.total, 0),
    /** The server hasn't answered yet */
    waiting: words !== '' && answer.words !== words && !failed,
    failed,
    retry: () => setRetries((n) => n + 1),
    /** «Mostra altri»: up to MORE of a list */
    more: (id: Bucket) => {
      const gen = generation.current;
      ask(id, MORE)
        .then((group) => {
          if (gen === generation.current) setAnswer((a) => ({ ...a, groups: a.groups.map((g) => (g.id === id ? group : g)) }));
        })
        .catch(() => {
          if (gen === generation.current) setFailed(true);
        });
    },
  };
}
