import type { ComponentProps } from 'react';
import { Stack } from '@viraui/react';

/** Facts in a row, a dot between two of them and none left alone where the row wraps (app.css) */
export function Dots({ className = '', ...stack }: ComponentProps<typeof Stack>) {
  return <Stack direction="row" wrap vAlign="safe center" columnGap="m" rowGap="s" className={`dots ${className}`.trim()} {...stack} />;
}
