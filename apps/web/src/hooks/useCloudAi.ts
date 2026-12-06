import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import type { CloudProvider } from '../../../../shared/cloudAi.ts';
import type { CloudChoice } from '../lib/privacyHints.ts';

// Which AI on the internet each profile uses, if any, read once per profile and kept here, so the privacy hints of
// Profilo, the guide and the letter follow «Quale AI usa» (lib/privacyHints.ts)

const known = new Map<string, CloudProvider | false>();
const asked = new Set<string>();
const listeners = new Set<() => void>();

/** «Quale AI usa» was read or changed (CloudAiSettings): every hint on screen follows at once */
export function cloudAiChanged(profileId: string, cloud: CloudProvider | false): void {
  if (known.get(profileId) === cloud) return;
  known.set(profileId, cloud);
  for (const listener of listeners) listener();
}

/**
 * The profile's AI: the company of its AI on the internet, this computer's (false), or not known yet (undefined; also
 * for no profile, '')
 */
export function useCloudAi(profileId: string): CloudChoice {
  const [, render] = useState(0);
  useEffect(() => {
    const listener = () => render((n) => n + 1);
    listeners.add(listener);
    if (profileId && !known.has(profileId) && !asked.has(profileId)) {
      asked.add(profileId);
      // Not readable (an old server, a profile not one's own): the hints just don't say where
      api.profileAi(profileId).then((v) => cloudAiChanged(profileId, v.cloud?.provider ?? false), () => asked.delete(profileId));
    }
    return () => {
      listeners.delete(listener);
    };
  }, [profileId]);
  return known.get(profileId);
}
