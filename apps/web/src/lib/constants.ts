import { INBOX_DAYS, SCORE_OK, SOURCE_LABEL } from '../../../../shared/rules.ts';
import type { PollSkip } from '../api.ts';

/** Days a job stays in "Da vedere" before moving to the archive (the server files the lists by it too) */
export { INBOX_DAYS, SOURCE_LABEL };

/** "LinkedIn: in pausa fino alle 15:30." for sources a manual search skipped */
export const skippedText = (skipped: PollSkip[] = []) =>
  skipped.map((s) => `${SOURCE_LABEL[s.id] ?? s.id}: ${s.reason}.`).join(' ');

/** Default minimum score in the "Da vedere" list: from "Adatto" up */
export const DEFAULT_MIN_SCORE = SCORE_OK;

/** Where Job Radar can be supported: the same as the README, SUPPORT.md and .github/FUNDING.yml */
export const SUPPORT_LINKS = [
  { label: 'GitHub Sponsors', url: 'https://github.com/sponsors/m-bonanno' },
  { label: 'Ko-fi', url: 'https://ko-fi.com/notsosnake' },
] as const;
