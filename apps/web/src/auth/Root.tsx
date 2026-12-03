import { useCallback, useEffect, useState } from 'react';
import { App } from '../App.tsx';
import { api, whenSignInNeeded, type AuthState } from '../api.ts';
import { SignIn } from './SignIn.tsx';

/**
 * Who is signed in decides what shows (AUTH_MODE=household): «Chi sei?» until someone is, then the app. A call that
 * finds the session ended brings the sign-in screen back. Without sign-in (the default) the app shows at once; if
 * the server can't be asked, the app shows too, with its own «Job Radar non risponde».
 */
export function Root() {
  const [state, setState] = useState<AuthState | 'unknown'>();
  const load = useCallback(() => {
    api.auth().then(setState, () => setState('unknown'));
  }, []);
  useEffect(() => {
    load();
    whenSignInNeeded(load);
    return () => whenSignInNeeded(undefined);
  }, [load]);

  if (state === undefined) return null;
  if (state !== 'unknown' && state.mode === 'household' && !state.user) return <SignIn state={state} onSignedIn={setState} />;
  const user = state === 'unknown' ? null : state.user;
  return (
    <App person={user} onPerson={(p) => state !== 'unknown' && setState({ ...state, user: p })}
      onSignOut={() => void api.signOut().then(setState, load)} />
  );
}
