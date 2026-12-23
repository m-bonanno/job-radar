import { ARCHIVE_BUCKETS, searchText } from '../../../../shared/rules.ts';
import type { ArchiveBucket, Match } from '../api.ts';
import { bucket, dateOf } from './matches.ts';
import { ARCHIVE_LABEL, listLabel, type JobList } from './nav.ts';

// The search of the header (#336): one over «Da vedere», «Salvati», «Candidature» and the archive's four lists. The
// first three are on the page whole and are searched here; the archive by the server, in the same text.

/** Where a posting is, as its address says it (postingHash) */
export type SearchList = Exclude<JobList, 'archive'> | ArchiveBucket;
export interface SearchGroup {
  id: SearchList;
  label: string;
  /** The postings to show, the newest first, and how many there are in all */
  list: Match[];
  total: number;
}

/** Postings of a group shown at first, and at most after «Mostra altri» */
export const SHOWN = 8;
export const MORE = 50;
/** One character finds nearly everything, and the archive holds thousands */
const LEAST = 2;

const OWN = ['inbox', 'saved', 'applied'] as const;
export const SEARCH_LISTS: readonly SearchList[] = [...OWN, ...ARCHIVE_BUCKETS];
const isArchive = (id: SearchList): id is ArchiveBucket => (ARCHIVE_BUCKETS as readonly string[]).includes(id);
export const searchLabel = (id: SearchList): string => (isArchive(id) ? `${listLabel('archive')} · ${ARCHIVE_LABEL[id]}` : listLabel(id));

/** The words to look for, or '' while there are too few */
export function searchWords(typed: string): string {
  const words = typed.trim().toLowerCase();
  return words.length < LEAST ? '' : words;
}

/** What is found in the lists the page has whole: no filter, score or trust hides a posting here */
export function ownHits(matches: readonly Match[], words: string, now = Date.now()): SearchGroup[] {
  const found = words ? matches.filter((m) => searchText(m).includes(words)) : [];
  return OWN.map((id) => {
    const list = found.filter((m) => bucket(m, now) === id).sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
    return { id, label: searchLabel(id), list, total: list.length };
  });
}
