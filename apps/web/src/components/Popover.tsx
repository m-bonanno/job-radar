import { useState, type ReactElement, type ReactNode } from 'react';
import { Popover as Pop } from '@viraui/react';

/**
 * A button that opens a small panel by it, on ViraUI's popover: it closes on Escape, on a click outside and when the
 * focus moves on, and gives the focus back. `children` may be a function given `close`, for a panel whose buttons lead
 * elsewhere (the bell's rows)
 */
export function Popover({ trigger, title, children, className }: {
  trigger: ReactElement; title: string; children: ReactNode | ((close: () => void) => ReactNode); className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Pop open={open} onOpenChange={setOpen}>
      <Pop.Trigger render={trigger} />
      <Pop.Sheet title={title} align="end" collisionPadding={12}>
        <div className={`popover-body ${className ?? ''}`}>{typeof children === 'function' ? children(() => setOpen(false)) : children}</div>
      </Pop.Sheet>
    </Pop>
  );
}
