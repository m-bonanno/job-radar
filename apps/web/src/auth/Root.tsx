import { useCallback, useEffect, useState } from 'react';
import { Stack } from '@viraui/react';
import { App } from '../App.tsx';
import { api, whenSignInNeeded, type AuthState } from '../api.ts';
import { fontReady } from '../lib/theme.ts';
import { SignIn } from './SignIn.tsx';

/**
 * Who is signed in decides what shows (AUTH_MODE=household): «Chi sei?» until someone is, then the app. A call that
 * finds the session ended brings the sign-in screen back. Without sign-in (the default) the app shows at once; if
 * the server can't be asked, the app shows too, with its own «Job Radar non risponde».
 */
export function Root() {
  const [state, setState] = useState<AuthState | 'unknown'>();
  const load = useCallback(() => {
    void Promise.all([api.auth().catch(() => 'unknown' as const), fontReady()]).then(([auth]) => setState(auth));
  }, []);
  useEffect(() => {
    load();
    whenSignInNeeded(load);
    return () => whenSignInNeeded(undefined);
  }, [load]);

  // The person's photo or first profile changed; not answered, what is on screen stays
  const refresh = useCallback(() => void api.auth().then(setState, () => undefined), []);

  // A moment, the time to ask the server and to get the font: the logo rather than a blank page
  if (state === undefined) {
    return (
      <Stack hAlign="safe center" vAlign="safe center" className="sign-in loading" render={<main aria-busy="true" />}>
        <img className="logo" src="/icon.svg" alt="Job Radar" />
      </Stack>
    );
  }
  if (state !== 'unknown' && state.mode === 'household' && !state.user) return <SignIn state={state} onSignedIn={setState} />;
  const user = state === 'unknown' ? null : state.user;
  return (
    <App person={user} thisComputer={state === 'unknown' || state.thisComputer}
      onPerson={(p) => setState((s) => (s && s !== 'unknown' && s.user ? { ...s, user: { ...s.user, ...p } } : s))}
      onRefresh={refresh}
      onSignOut={() => void api.signOut().then(setState, load)} />
  );
}
