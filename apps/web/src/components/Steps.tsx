import type { ReactElement, ReactNode } from 'react';
import { Stack, Text } from '@viraui/react';
import { CopyButton } from './CopyButton.tsx';
import { Row } from './Section.tsx';

const list = (tag: ReactElement, items: readonly ReactNode[], size: 's' | 'm' = 's') => (
  <Stack rowGap="s" render={<Text size={size} maxWidth="70ch" render={tag} />}>{items.map((item, i) => <li key={i}>{item}</li>)}</Stack>
);

/** What to do, one step after the other */
export const Steps = ({ steps, size }: { steps: readonly ReactNode[]; size?: 's' | 'm' }) => list(<ol />, steps, size);

/** Short things one under the other, each with its dot */
export const Bullets = ({ items, size }: { items: readonly ReactNode[]; size?: 's' | 'm' }) => list(<ul />, items, size);

/** Something to type as it is */
export function Code({ children }: { children: string }) {
  return <Text size="s" family="mono" render={<code />}>{children}</Text>;
}

/** A command, and the button that copies it */
export function Command({ text, label }: { text: string; label?: string }) {
  return <Row><Code>{text}</Code><CopyButton text={text} label={label} size="s" /></Row>;
}
