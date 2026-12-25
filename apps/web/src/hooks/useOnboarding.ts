import { useEffect, useState } from 'react';
import { api, type Profile, type Status } from '../api.ts';
import { hideSteps, onboardingSteps, stepsHidden, type OnboardingState, type Step } from '../lib/onboarding.ts';
import { useCloudAi } from './useCloudAi.ts';

/**
 * «Primi passi» of the profile on screen (lib/onboarding.ts): its steps, each done or not, for the box above the jobs,
 * the guide and the header (which keeps quiet about what the box already says). Undefined until known (the AI's
 * state is asked once, and again when it changes or the page is back in front: Ollama installed or opened in another
 * window doesn't change the status yet). A member has no AI step.
 */
export function useOnboarding(profile: Profile | undefined, status: Status | undefined, manage: boolean): Step[] | undefined {
  // The AI on this computer: a model chosen, or Ollama not answering (undefined: not known yet)
  const [ai, setAi] = useState<Pick<OnboardingState, 'model' | 'ollamaOff'>>();
  const cloud = useCloudAi(profile?.id ?? '');

  useEffect(() => {
    if (!manage) {
      setAi({ model: true });
      return;
    }
    // A failed ask keeps what was known (nothing, the first time: no box)
    const ask = () => api.models()
      .then((m) => setAi({ model: m.current !== null, ollamaOff: m.off ? (m.answered ? 'open' : 'install') : undefined }))
      .catch(() => undefined);
    const back = () => {
      if (document.visibilityState === 'visible') void ask();
    };
    void ask();
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [status?.llm.healthy, status?.llm.setup, manage]);

  // «Il tuo CV» counts too: the AI reads it when no file is uploaded. Asked again when the profile changes
  const [written, setWritten] = useState<Record<string, boolean>>({});
  const uploaded = Boolean(profile?.cvFiles.length);
  useEffect(() => {
    if (!profile || uploaded) return;
    const answer = (yes: boolean) => setWritten((w) => ({ ...w, [profile.id]: yes }));
    api.cvDoc(profile.id).then(({ doc }) => answer(doc !== null), () => answer(false));
  }, [profile, uploaded]);

  const cv = uploaded || (profile && written[profile.id]);
  if (!profile || !status || ai === undefined || cv === undefined) return undefined;
  return onboardingSteps({
    ...ai,
    // Off on purpose: nothing to install
    model: ai.model || status.llm.setup === 'off',
    cloudAi: Boolean(cloud),
    source: status.sources.some((s) => s.enabled),
    cv,
    home: Boolean(profile.home?.address),
    telegram: {
      token: status.telegram.token,
      configured: status.telegram.configured,
      ownChat: Boolean(profile.notify.chatId),
      on: profile.notify.telegram,
    },
  }, manage);
}

/** «Nascondi» on the box's optional steps, for the profile on screen, and «Mostra di nuovo i primi passi» */
export function useStepsHidden(profileId: string | undefined): [boolean, (hidden: boolean) => void] {
  // Kept here too, for a browser that keeps nothing: hidden until the page is reloaded
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const hidden = profileId ? chosen[profileId] ?? stepsHidden(profileId) : false;
  const setHidden = (next: boolean) => {
    if (!profileId) return;
    hideSteps(profileId, next);
    setChosen((c) => ({ ...c, [profileId]: next }));
  };
  return [hidden, setHidden];
}
