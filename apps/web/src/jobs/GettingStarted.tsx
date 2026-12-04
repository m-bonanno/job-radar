import { useEffect, useState } from 'react';
import { api, type Profile, type Status } from '../api.ts';
import { onboardingSteps, onboardingView, type OnboardingState } from '../lib/onboarding.ts';
import type { Go } from '../lib/sections.ts';

// «Nascondi» on the optional steps, per profile, in this browser only
const hiddenKey = (profileId: string) => `job-radar:onboarding-hidden:${profileId}`;
function isHidden(profileId: string): boolean {
  try {
    return localStorage.getItem(hiddenKey(profileId)) === '1';
  } catch {
    return false;
  }
}
function hide(profileId: string): void {
  try {
    localStorage.setItem(hiddenKey(profileId), '1');
  } catch {
    // storage blocked: hidden until the page is reloaded
  }
}

/**
 * What a new install still needs before jobs arrive and get a score, shown above the jobs, each step with
 * a link to where it is done. Once the required steps are done, the optional ones still open stay as
 * «Per completare», until done or hidden. `onGuide` opens «Primi passi», the same steps one a screen (not given
 * inside it).
 */
export function GettingStarted(props: { profile: Profile; status: Status | undefined; go: Go; manage: boolean; onGuide?: () => void }) {
  const { profile, status, go, manage, onGuide } = props;
  // The AI on this computer: a model chosen, or Ollama not answering (undefined: not known yet)
  const [ai, setAi] = useState<Pick<OnboardingState, 'model' | 'ollamaOff'>>();
  // Hidden in this session (also when the browser keeps nothing), by profile
  const [hiddenNow, setHiddenNow] = useState<string[]>([]);

  // Asked again when the AI's state changes (a model downloaded or chosen), and when the page is back in front: Ollama
  // installed or opened in another window doesn't change that state yet. A member has no model step.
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
  }, [status?.llm.healthy, manage]);

  if (!status || ai === undefined) return null;
  const steps = onboardingSteps({
    ...ai,
    cloudAi: status.cloudAi.some((c) => c.profileId === profile.id),
    source: status.sources.some((s) => s.enabled),
    cv: profile.cvFiles.length > 0,
    home: Boolean(profile.home?.address),
    telegram: {
      token: status.telegram.token,
      configured: status.telegram.configured,
      ownChat: Boolean(profile.notify.chatId),
      on: profile.notify.telegram,
    },
  }, manage);
  const view = onboardingView(steps, hiddenNow.includes(profile.id) || isHidden(profile.id));
  if (!view) return null;

  return (
    <section className={`getting-started ${view.required ? '' : 'later'}`} aria-label={view.title}>
      <div className="gs-head">
        <h2>{view.title}</h2>
        {view.canHide && (
          <button type="button" className="link small" onClick={() => {
            hide(profile.id);
            setHiddenNow((ids) => [...ids, profile.id]);
          }}>Nascondi</button>
        )}
      </div>
      {!view.required && <p className="muted small">Job Radar è pronto. Questi passi sono facoltativi:</p>}
      {view.required && onGuide && (
        <p className="small">
          <button type="button" className="link" onClick={onGuide}>Fai i primi passi guidati</button>
          <span className="muted">: una cosa alla volta, sempre qui.</span>
        </p>
      )}
      <ol>
        {view.steps.map((s) => (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <span className="gs-mark" aria-hidden="true">{s.done ? '✓' : ''}</span>
            <div>
              {s.done ? <span><span className="sr-only">Fatto: </span>{s.text}</span> : (
                <button type="button" className="link" onClick={() => go(s.tab, s.section)}>{s.text}</button>
              )}
              {view.required && s.optional && <span className="muted small"> (facoltativo)</span>}
              {!s.done && <p className="muted small">{s.hint}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
