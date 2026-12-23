import { useSyncExternalStore } from 'react';
import type { Match } from '../api.ts';
import { markOpened, onOpened, wasOpened } from '../lib/visits.ts';

/** Whether a posting's page was opened from here, now or before in this browser, and what says it was: its card and the open posting agree */
export function useOpened({ profileId, jobId }: Pick<Match, 'profileId' | 'jobId'>): [boolean, () => void] {
  const read = () => wasOpened(profileId, jobId);
  return [useSyncExternalStore(onOpened, read, read), () => markOpened(profileId, jobId)];
}
