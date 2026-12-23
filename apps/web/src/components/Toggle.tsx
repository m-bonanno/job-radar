import { useId } from 'react';
import { Switch, type SwitchProps } from '@viraui/react';

/**
 * ViraUI's switch with its label, for a choice that acts at once (one that waits for «Salva» is a Check). As there, its
 * name is the label alone, not the explanation too
 */
export function Toggle({ label, ...props }: Omit<SwitchProps, 'size'>) {
  const id = useId();
  return <Switch size="m" vPadding="xs" aria-labelledby={id} label={<span id={id}>{label}</span>} {...props} />;
}
