import type { Me } from '../../../../shared/types.ts';
import { canManage } from './auth.ts';

export type AccountEntry = 'settings' | 'profile' | 'career' | 'look' | 'pin' | 'new-profile' | 'sign-out';

/**
 * The entries of the menu under one's name, in their order. Impostazioni only for whoever manages Job Radar (and only
 * where the header has no room for the gear: viraui-theme.css); `canNew`: the header has no menu of the profiles
 */
export function accountEntries({ person, canNew }: { person: Me; canNew: boolean }): AccountEntry[] {
  return [
    ...(canManage(person) ? ['settings' as const] : []),
    ...(person.profileId ? ['profile' as const, 'career' as const] : []),
    'look',
    'pin',
    ...(canNew ? ['new-profile' as const] : []),
    'sign-out',
  ];
}
