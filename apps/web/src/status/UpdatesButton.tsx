import type { UpdateStatus } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Popover } from '../components/Popover.tsx';
import { updatesButton } from '../lib/updates.ts';
import { Updates } from './StatusView.tsx';

/**
 * The button next to the logo (#261), for whoever manages Job Radar: an amber mark while a newer version is out; a
 * click opens «Aggiornamenti» as in Stato, with «Controlla adesso» and, in the desktop app, «Aggiorna ora». It
 * needs no profile, so an install with none can update too
 */
export function UpdatesButton({ update, version }: { update: UpdateStatus; version: string }) {
  const button = updatesButton(update);
  return (
    <Popover className="updates" buttonLabel={button.label} buttonTitle={button.label} button={(
      <>
        <Icon d={ICON.refresh} />
        {button.mark && <span className="updates-mark" aria-hidden="true" />}
      </>
    )}>
      <Updates update={update} version={version} inPanel />
    </Popover>
  );
}
