import type { ReactNode } from 'react';
import { Stack, Text } from '@viraui/react';
import { CopyButton } from './CopyButton.tsx';
import { Row } from './Section.tsx';

/** What to do, one step after the other */
export function Steps({ steps }: { steps: readonly ReactNode[] }) {
  return (
    <Stack rowGap="s" render={<Text size="s" maxWidth="70ch" render={<ol />} />}>
      {steps.map((step, i) => <li key={i}>{step}</li>)}
    </Stack>
  );
}

/** Something to type as it is */
export function Code({ children }: { children: string }) {
  return <Text size="s" family="mono" render={<code />}>{children}</Text>;
}

/** A command, and the button that copies it */
export function Command({ text, label }: { text: string; label?: string }) {
  return <Row><Code>{text}</Code><CopyButton text={text} label={label} size="s" /></Row>;
}
