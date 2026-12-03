import { createHash } from 'node:crypto';
import { legacyIdOf, matchRow } from './db.ts';

/** The short check of a match's ids that a button carries */
const checkOf = (jobId: string, profileId: string) => createHash('sha1').update(`${jobId}|${profileId}`).digest('hex').slice(0, 6);

/**
 * What a Telegram button carries to point at a match: "123:ab12cd", the match's row and a short check of
 * its ids (a reused row number won't match). Fits Telegram's 64 bytes of callback data.
 */
export function buttonRef(jobId: string, profileId: string): string | undefined {
  const row = matchRow(jobId, profileId);
  if (row === undefined) return undefined;
  return `${row}:${checkOf(jobId, profileId)}`;
}

/**
 * Does a button's check fit the match at its row? Buttons sent before the profiles moved into the database carry
 * a check made with the profile's old id (legacy_id): they keep working.
 */
export function refFits(check: string, at: { jobId: string; profileId: string }): boolean {
  if (checkOf(at.jobId, at.profileId) === check) return true;
  const legacy = legacyIdOf(at.profileId);
  return legacy !== undefined && checkOf(at.jobId, legacy) === check;
}
