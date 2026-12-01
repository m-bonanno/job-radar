import { createHash } from 'node:crypto';
import { matchRow } from './db.ts';

/**
 * What a Telegram button carries to point at a match: "123:ab12cd", the match's row and a short check of
 * its ids (a reused row number won't match). Fits Telegram's 64 bytes of callback data.
 */
export function buttonRef(jobId: string, profileId: string): string | undefined {
  const row = matchRow(jobId, profileId);
  if (row === undefined) return undefined;
  return `${row}:${createHash('sha1').update(`${jobId}|${profileId}`).digest('hex').slice(0, 6)}`;
}
