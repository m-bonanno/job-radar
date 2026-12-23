import { useRef, useState, useSyncExternalStore } from 'react';
import { Button, Menu, Stack, Text } from '@viraui/react';
import type { Me, Person } from '../../../../shared/types.ts';
import { ICON, Icon } from '../components/Icon.tsx';
import { Initial } from '../components/Initial.tsx';
import { inPage } from '../components/SectionNav.tsx';
import { accountEntries, type AccountEntry } from '../lib/account.ts';
import { ROLE_LABEL } from '../lib/auth.ts';
import { hashOf, TAB_LABEL } from '../lib/nav.ts';
import { lookNow, MODES, onLook, saveLook, THEMES, type Mode, type Theme } from '../lib/theme.ts';
import { PinWindow } from './PinWindow.tsx';

/** The theme, and light or dark, as in Impostazioni → «Aspetto» (ThemeField), where a member can't go */
function LookMenu() {
  const look = useSyncExternalStore(onLook, lookNow, lookNow);
  return (
    <Menu.Submenu>
      <Menu.SubmenuTrigger addon={<Icon d={ICON.palette} />}>Aspetto</Menu.SubmenuTrigger>
      <Menu.Popup positionMethod="fixed">
        <Menu.Group label="Solo su questo dispositivo">
          <Menu.RadioGroup label="Tema" value={look.theme} onValueChange={(theme: Theme) => saveLook({ theme })}>
            {(Object.keys(THEMES) as Theme[]).map((theme) => (
              <Menu.RadioItem key={theme} value={theme} addon={<span className="theme-dot" data-theme={theme} />}>{THEMES[theme]}</Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
          <Menu.Separator />
          <Menu.RadioGroup label="Chiaro o scuro" value={look.mode} onValueChange={(mode: Mode) => saveLook({ mode })}>
            {(Object.keys(MODES) as Mode[]).map((mode) => <Menu.RadioItem key={mode} value={mode}>{MODES[mode]}</Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Group>
      </Menu.Popup>
    </Menu.Submenu>
  );
}

/**
 * In the header (AUTH_MODE=household): who is signed in, by photo or initial (a phone has no room for the name, and the
 * person beside it is whose postings these are: ProfileMenu), and the menu under it
 */
export function AccountMenu({ person, thisComputer, onPerson, onSignOut, onManage, onOwn, onNewProfile }: {
  person: Me;
  /** On the computer where Job Radar runs (AuthState.thisComputer) */
  thisComputer: boolean;
  onPerson: (p: Person) => void;
  onSignOut: () => void;
  /** Impostazioni, for whoever manages Job Radar: here where the header has no room for the gear (viraui-theme.css) */
  onManage: () => void;
  /** A page of their own profile (person.profileId) */
  onOwn: (page: 'profile' | 'career') => void;
  /** «Nuovo profilo» (for someone else), where the header has no menu of the profiles (ProfileMenu) */
  onNewProfile?: () => void;
}) {
  const { name, photo } = person;
  const [pin, setPin] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const entry = (id: AccountEntry) => {
    switch (id) {
      case 'settings': return (
        <Menu.LinkItem key={id} closeOnClick className="when-narrow" addon={<Icon d={ICON.gear} />} href={hashOf('settings')} onClick={(e) => {
          if (!inPage(e)) return;
          e.preventDefault();
          onManage();
        }}>{TAB_LABEL.settings}</Menu.LinkItem>
      );
      case 'profile': return <Menu.Item key={id} addon={<Icon d={ICON.user} />} onClick={() => onOwn('profile')}>Il mio profilo</Menu.Item>;
      case 'career': return <Menu.Item key={id} addon={<Icon d={ICON.briefcase} />} onClick={() => onOwn('career')}>{TAB_LABEL.career}</Menu.Item>;
      case 'look': return <LookMenu key={id} />;
      case 'pin': return <Menu.Item key={id} addon={<Icon d={ICON.lock} />} onClick={() => setPin(true)}>PIN</Menu.Item>;
      case 'new-profile': return <Menu.Item key={id} addon={<Icon d={ICON.plus} />} onClick={onNewProfile}>Nuovo profilo</Menu.Item>;
      case 'sign-out': return [
        <Menu.Separator key="line" />,
        <Menu.Item key={id} addon={<Icon d={ICON.exit} />} onClick={onSignOut}>Esci</Menu.Item>,
      ];
    }
  };
  return (
    <>
      {/* A theme with other letters moves the button, which would close the menu while themes are being tried */}
      <Menu onOpenChange={(open, d) => {
        if (!open && d.reason === 'imperative-action') d.cancel();
      }}>
        <Menu.Trigger render={(
          <Button ref={button} variant="flat" className="who" aria-label={`${name}: il tuo menu`} addon={<Initial name={name} photo={photo} />}>
            <span className="who-name">{name}</span>
          </Button>
        )} />
        <Menu.Popup align="end" positionMethod="fixed">
          <Menu.Group label={(
            <Stack direction="row" vAlign="center" columnGap="s">
              <Initial name={name} photo={photo} size="m" />
              <Stack rowGap="s">
                <Text size="m" weight="semibold" tone="default">{name}</Text>
                <Text size="s" weight="regular" tone="muted">{ROLE_LABEL[person.role]}</Text>
              </Stack>
            </Stack>
          )}>
            {accountEntries({ person, canNew: onNewProfile !== undefined }).map(entry)}
          </Menu.Group>
        </Menu.Popup>
      </Menu>
      {/* What it was opened from is gone with the menu: the focus goes back to the menu's button */}
      <PinWindow person={person} thisComputer={thisComputer} onPerson={onPerson} open={pin} onClose={() => setPin(false)}
        onClosed={() => button.current?.focus()} />
    </>
  );
}
