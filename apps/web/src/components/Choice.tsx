import type { ComponentProps } from 'react';
import { Select, Stack } from '@viraui/react';

type Props<T> = Pick<ComponentProps<typeof Select>, 'aria-label' | 'description' | 'disabled' | 'label' | 'ref'> & {
  options: readonly (readonly [value: T, label: string])[];
  value: T;
  onChange: (value: T) => void;
  /** Beside other things in a row: as wide as this, whatever is chosen */
  minWidth?: string;
};

/**
 * One of a few: ViraUI's Select, with its values as they are (a number stays a number). To it each is its place in the
 * list: an empty one would be drawn in grey, as if nothing were chosen
 */
export function Choice<T extends string | number>({ options, value, onChange, minWidth, ...select }: Props<T>) {
  return (
    <Stack minWidth={minWidth} maxWidth="24rem">
      <Select {...select} items={options.map(([, label], i) => ({ value: String(i), label }))} alignListWithTrigger={false}
        // A choice that is gone (a type of work taken away): the first, as the browser's own menu does
        value={String(Math.max(0, options.findIndex(([v]) => v === value)))} onValueChange={(i) => onChange(options[Number(i)][0])}>
        {options.map(([v, label], i) => <Select.Option key={v} value={String(i)}>{label}</Select.Option>)}
      </Select>
    </Stack>
  );
}
