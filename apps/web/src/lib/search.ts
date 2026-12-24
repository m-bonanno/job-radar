import { ARCHIVE_BUCKETS } from '../../../../shared/rules.ts';
import type { ArchiveBucket, Bucket, Match } from '../api.ts';
import { ARCHIVE_LABEL, listLabel } from './nav.ts';

// The search of the header (#336): one over «Da vedere», «Salvati», «Candidature» and the archive's four lists, all by
// the server, which has the postings' text (searcher in shared/rules.ts)

export interface SearchGroup {
  /** Where its postings are, as their address says it (postingHash) */
  id: Bucket;
  label: string;
  /** The postings to show, and how many there are in all */
  list: Match[];
  total: number;
}

/** Postings of a group shown at first, and at most after «Mostra altri» */
export const SHOWN = 8;
export const MORE = 50;
/** One character finds nearly everything, and the archive holds thousands */
const LEAST = 2;

const isArchive = (id: Bucket): id is ArchiveBucket => (ARCHIVE_BUCKETS as readonly string[]).includes(id);
export const searchLabel = (id: Bucket): string => (isArchive(id) ? `${listLabel('archive')} · ${ARCHIVE_LABEL[id]}` : listLabel(id));

/** The words to look for, or '' while there are too few */
export function searchWords(typed: string): string {
  const words = typed.trim().toLowerCase();
  return words.length < LEAST ? '' : words;
}
