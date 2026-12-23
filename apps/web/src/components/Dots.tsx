import type { ReactNode } from 'react';
import { Stack } from '@viraui/react';

/** Facts in a row, a dot between two of them and none left alone where the row wraps (app.css) */
export function Dots({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <Stack direction="row" wrap vAlign="safe center" columnGap="m" rowGap="s" className={`dots ${className}`.trim()}>{children}</Stack>;
}
