import { Button } from '@viraui/react';
import type { UpdateStatus } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Popover } from '../components/Popover.tsx';
import { newerVersion } from '../lib/updates.ts';
import { Updates } from './Updates.tsx';

/**
 * «Nuova versione» in the header while one is out (#261), for whoever manages Job Radar: a click opens «Aggiornamenti»
 * as in Stato, with how to update and, in the desktop app, «Aggiorna ora». It needs no profile, so an install with none
 * can update too
 */
export function UpdatesButton({ update, version }: { update: UpdateStatus; version: string }) {
  const newer = newerVersion(update);
  if (!newer) return null;
  return (
    <Popover className="updates" title="Aggiornamenti" trigger={(
      <Button size="s" variant="secondary" className="updates-button" addon={<Icon d={ICON.download} />} aria-label="Nuova versione" title={`C'è la versione ${newer}`}>
        <span className="updates-word">Nuova versione</span>
      </Button>
    )}>
      <Updates update={update} version={version} inPanel />
    </Popover>
  );
}
