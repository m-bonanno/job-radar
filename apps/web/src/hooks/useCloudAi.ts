import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { CloudChoice } from '../lib/privacyHints.ts';

// Whether each profile uses Claude on the internet, read once per profile and kept here, so the privacy hints of
// Profilo, the guide and the letter follow «Quale AI usa» (lib/privacyHints.ts)

const known = new Map<string, boolean>();
const asked = new Set<string>();
const listeners = new Set<() => void>();

/** «Quale AI usa» was read or changed (CloudAiSettings): every hint on screen follows at once */
export function cloudAiChanged(profileId: string, cloud: boolean): void {
  if (known.get(profileId) === cloud) return;
  known.set(profileId, cloud);
  for (const listener of listeners) listener();
}

/** The profile's AI: Claude on the internet (true), this computer's (false), or not known yet (undefined) */
export function useCloudAi(profileId: string): CloudChoice {
  const [, render] = useState(0);
  useEffect(() => {
    const listener = () => render((n) => n + 1);
    listeners.add(listener);
    if (!known.has(profileId) && !asked.has(profileId)) {
      asked.add(profileId);
      // Not readable (an old server, a profile not one's own): the hints just don't say where
      api.profileAi(profileId).then((v) => cloudAiChanged(profileId, v.cloud !== null), () => asked.delete(profileId));
    }
    return () => {
      listeners.delete(listener);
    };
  }, [profileId]);
  return known.get(profileId);
}
