import type { PollSkip, SourceId } from '../api.ts';

export const SOURCE_LABEL: Record<SourceId, string> = { jooble: 'Jooble', linkedin: 'LinkedIn', freehire: 'freehire', manual: 'Aggiunto da te' };

/** "LinkedIn: in pausa fino alle 15:30." for sources a manual search skipped */
export const skippedText = (skipped: PollSkip[] = []) =>
  skipped.map((s) => `${SOURCE_LABEL[s.id] ?? s.id}: ${s.reason}.`).join(' ');

/** Default minimum score in the "Da vedere" list */
export const DEFAULT_MIN_SCORE = 50;

/** Days a job stays in "Da vedere" before moving to the archive (unless saved or acted on) */
export const INBOX_DAYS = 21;
