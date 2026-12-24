import { useState, type ReactElement, type ReactNode } from 'react';
import { Popover as Pop } from '@viraui/react';

/**
 * A button that opens a small panel by it, on ViraUI's popover: it closes on Escape, on a click outside and when the
 * focus moves on, and gives the focus back. `children` may be a function given `close`, for a panel whose buttons lead
 * elsewhere (the bell's rows). It stays where it opened while the page scrolls under it: «Filtri» is used looking at the
 * list, and its button scrolls away
 */
export function Popover({ trigger, title, children }: {
  trigger: ReactElement; title: string; children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  // Where the button was when it opened: placed by that, not by the button, the panel doesn't go away with it
  const [anchor, setAnchor] = useState<{ getBoundingClientRect: () => DOMRect }>();
  return (
    <Pop open={open} onOpenChange={(next, { trigger: button }) => {
      const at = next && button?.getBoundingClientRect();
      if (at) setAnchor({ getBoundingClientRect: () => at });
      setOpen(next);
    }}>
      <Pop.Trigger render={trigger} />
      <Pop.Sheet title={title} align="end" collisionPadding={12} anchor={anchor} positionMethod="fixed">
        <div className="popover-body">{typeof children === 'function' ? children(() => setOpen(false)) : children}</div>
      </Pop.Sheet>
    </Pop>
  );
}
