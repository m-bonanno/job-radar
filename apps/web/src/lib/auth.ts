import { pinInput } from '../../../../shared/rules.ts';
import type { AuthMode, AuthState, Person, PersonDetail, Profile, UserRole } from '../api.ts';

// Signing in at home (AUTH_MODE=household): the steps of «Chi sei?», who may open «Gestione», and «Persone». No
// DOM here: tested in Node (apps/web/test).

/** What the sign-in screen shows */
export type SignInStep =
  /** This computer, nobody yet: the first person, an admin */
  | { kind: 'first' }
  /** Another device, nobody yet: the first person is made on the computer */
  | { kind: 'wait-first' }
  /** Another device: the household's password first */
  | { kind: 'door' }
  | { kind: 'people'; people: Person[] }
  | { kind: 'pin'; person: Person; people: Person[] };

export function firstStep(state: AuthState): SignInStep {
  if (state.firstRun) return state.thisComputer ? { kind: 'first' } : { kind: 'wait-first' };
  if (state.door || !state.people) return { kind: 'door' };
  return { kind: 'people', people: state.people };
}

/** A name tapped: its PIN next, or straight in */
export const afterPick = (person: Person, people: Person[]): SignInStep | 'sign-in' =>
  (person.hasPin ? { kind: 'pin', person, people } : 'sign-in');

/**
 * «Più persone in casa» changed in the desktop app (#163): whether Job Radar came back signing in the way asked, asked
 * every `everyMs` up to `tries` times. The old server may still answer for a moment, then none does while it restarts
 */
export async function backIn(
  mode: AuthMode, ask: () => Promise<AuthState>, wait: (ms: number) => Promise<unknown>, tries = 60, everyMs = 1500,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    await wait(everyMs);
    try {
      if ((await ask()).mode === mode) return true;
    } catch {
      // Restarting: no answer yet
    }
  }
  return false;
}

/** Impostazioni and Stato: for admins, and for everyone when nobody signs in */
export const canManage = (person: Person | null) => person === null || person.role === 'admin';

export const ROLE_LABEL: Record<UserRole, string> = { admin: 'Amministra', member: 'Usa Job Radar' };

/** A PIN typed in a form: the PIN, null when left empty, or what is wrong with it */
export function typedPin(text: string): string | null | { error: string } {
  return pinInput(text.trim());
}

/** The person a profile is theirs, '' when nobody's */
export const ownerOfProfile = (people: PersonDetail[], profileId: string) =>
  people.find((p) => p.profileIds.includes(profileId))?.id ?? '';

/** The profiles nobody has: only admins see them */
export const orphanProfiles = (people: PersonDetail[], profiles: Pick<Profile, 'id'>[]) =>
  profiles.filter((p) => ownerOfProfile(people, p.id) === '');
