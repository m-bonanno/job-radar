import { Button, Menu } from '@viraui/react';
import type { Profile } from '../api.ts';
import { ICON, Icon } from './Icon.tsx';

/** Whose postings these are, in the header: the profiles, one chosen, and «Nuovo profilo» */
export function ProfileMenu({ profiles, profileId, onPick, onNew }: {
  profiles: readonly Pick<Profile, 'id' | 'name'>[]; profileId: string | undefined; onPick: (id: string) => void;
  /** Absent where no profile can be made (the demo) */
  onNew?: () => void;
}) {
  const name = profiles.find((p) => p.id === profileId)?.name ?? '';
  return (
    <Menu>
      <Menu.Trigger render={(
        <Button variant="flat" className="who" aria-label={`Profilo: ${name}`} addon={<Icon d={ICON.user} />}>
          <span className="who-name">{name}</span>
        </Button>
      )} />
      <Menu.Popup align="end">
        <Menu.RadioGroup label="Annunci per" value={profileId} onValueChange={onPick}>
          {profiles.map((p) => <Menu.RadioItem key={p.id} value={p.id} closeOnClick>{p.name}</Menu.RadioItem>)}
        </Menu.RadioGroup>
        {onNew && (
          <>
            <Menu.Separator />
            <Menu.Item addon={<Icon d={ICON.plus} />} onClick={onNew}>Nuovo profilo</Menu.Item>
          </>
        )}
      </Menu.Popup>
    </Menu>
  );
}
