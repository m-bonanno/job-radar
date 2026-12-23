import type { ReactElement, ReactNode } from 'react';
import { Popover, Stack } from '@viraui/react';

/**
 * Words with an explanation, shown by a dotted underline: it opens under the pointer, at a tap and with Enter, and
 * screen readers hear it on the words themselves. ViraUI's popover, as its tooltip doesn't open at a tap
 */
export function Tip({ title, text, children = title, render = <span /> }: {
  /** What the explanation is about: the words themselves, unless `children` says them otherwise */
  title: string; text: string; children?: ReactNode;
  /** What holds the words, when it isn't plain text (a chip) */
  render?: ReactElement;
}) {
  return (
    <Popover>
      <Popover.Trigger openOnHover nativeButton={false} render={render} className="tip" aria-description={text}>{children}</Popover.Trigger>
      <Popover.Sheet title={title} description={<Stack maxWidth="40ch" render={<span />}>{text}</Stack>} align="start" collisionPadding={12} />
    </Popover>
  );
}
