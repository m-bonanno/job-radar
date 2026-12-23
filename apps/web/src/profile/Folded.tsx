import type { ReactNode } from 'react';
import { Bleed, Disclosure, Text } from '@viraui/react';

/**
 * A part rarely wanted, folded under its title in line with the card's text. The browser's own search finds and opens
 * it (`hiddenUntilFound`)
 */
export function Folded({ title, open, children }: {
  title: string;
  /** Unfolded at first */
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <Bleed amount="m">
      <Disclosure defaultOpen={open}>
        <Disclosure.Trigger radius="m" iconPosition="start"><Text weight="semibold">{title}</Text></Disclosure.Trigger>
        <Disclosure.Panel hiddenUntilFound><div className="folded-part">{children}</div></Disclosure.Panel>
      </Disclosure>
    </Bleed>
  );
}
