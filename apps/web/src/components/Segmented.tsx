import type { ReactNode } from 'react';
import { Stack, Surface, Text, ToggleGroup, ToggleTextButton } from '@viraui/react';

export interface SegmentedOption<T extends string> {
  id: T;
  label: ReactNode;
}

/** A row of choices of which one always holds, in a frame as wide as they are (aria-pressed on the chosen one) */
export function Segmented<T extends string>({ options, value, onChange, label, named = false }: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  /** Its name above it too, like a field's */
  named?: boolean;
}) {
  const row = (
    <Stack direction="row">
      <Surface border="all" radius="m" hPadding="2xs" vPadding="2xs">
        {/* Pressing the chosen one again would leave none */}
        <ToggleGroup aria-label={label} value={[value]} onValueChange={([next]) => next && onChange(next as T)} className="segmented">
          {options.map((o) => (
            <ToggleTextButton key={o.id} value={o.id} size="s" radius="auto" pressedVariant="primary">{o.label}</ToggleTextButton>
          ))}
        </ToggleGroup>
      </Surface>
    </Stack>
  );
  return named ? <Stack rowGap="s"><Text size="s" weight="semibold">{label}</Text>{row}</Stack> : row;
}
