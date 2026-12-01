import { SCORE_OK, SOURCE_LABEL } from '../../../../shared/rules.ts';
import type { PollSkip } from '../api.ts';

export { SOURCE_LABEL };

/** "LinkedIn: in pausa fino alle 15:30." for sources a manual search skipped */
export const skippedText = (skipped: PollSkip[] = []) =>
  skipped.map((s) => `${SOURCE_LABEL[s.id] ?? s.id}: ${s.reason}.`).join(' ');

/** Default minimum score in the "Da vedere" list: from "Adatto" up */
export const DEFAULT_MIN_SCORE = SCORE_OK;

/** Days a job stays in "Da vedere" before moving to the archive (unless saved or acted on) */
export const INBOX_DAYS = 21;
