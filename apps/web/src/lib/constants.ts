import { INBOX_DAYS, SCORE_OK, SOURCE_LABEL } from '../../../../shared/rules.ts';
import type { PollSkip } from '../api.ts';

/** Days a job stays in "Da vedere" before moving to the archive (the server files the lists by it too) */
export { INBOX_DAYS, SOURCE_LABEL };

/** "LinkedIn: in pausa fino alle 15:30." for sources a manual search skipped */
export const skippedText = (skipped: PollSkip[] = []) =>
  skipped.map((s) => `${SOURCE_LABEL[s.id] ?? s.id}: ${s.reason}.`).join(' ');

/** After «Rivaluta»: how many postings the AI judges again, and that the new scores come one by one */
export const rescoreText = (count: number) =>
  (count === 0
    ? 'Nessun annuncio da rivalutare.'
    : `L'AI rivaluta ${count === 1 ? '1 annuncio' : `${count} annunci`}: i nuovi punteggi compaiono man mano.`);

/** Default minimum score in the "Da vedere" list: from "Adatto" up */
export const DEFAULT_MIN_SCORE = SCORE_OK;

/** Where Job Radar can be supported: the same as the README, SUPPORT.md and .github/FUNDING.yml */
export const SUPPORT_LINKS = [
  { label: 'GitHub Sponsors', url: 'https://github.com/sponsors/m-bonanno' },
  { label: 'Ko-fi', url: 'https://ko-fi.com/notsosnake' },
] as const;

/** The install guide's part on opening Job Radar from a phone (Tailscale, or the home Wi-Fi) */
export const PHONE_GUIDE_URL = 'https://github.com/m-bonanno/job-radar/blob/main/docs/install.md#from-a-phone';
