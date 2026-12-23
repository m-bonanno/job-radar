import type { ReactNode } from 'react';
import { Bleed, Disclosure, Stack, Text } from '@viraui/react';

/**
 * A part rarely wanted, folded under its title in line with the text around it. The browser's own search finds and
 * opens it (`hiddenUntilFound`)
 */
export function Folded({ title, open, quiet = false, children }: {
  title: ReactNode;
  /** Unfolded at first */
  open?: boolean;
  /** Small and muted: a detail of what is above, not a part of its own */
  quiet?: boolean;
  children: ReactNode;
}) {
  const edge = quiet ? 's' : 'm';
  return (
    <Bleed amount={edge}>
      <Disclosure defaultOpen={open}>
        <Disclosure.Trigger radius="m" iconPosition="start" hPadding={edge}>
          {quiet ? <Text size="s" tone="muted">{title}</Text> : <Text weight="semibold">{title}</Text>}
        </Disclosure.Trigger>
        <Disclosure.Panel hiddenUntilFound>
          <Stack rowGap="m" hPadding={edge} vPadding={['s', 'xs']}>{children}</Stack>
        </Disclosure.Panel>
      </Disclosure>
    </Bleed>
  );
}
