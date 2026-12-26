import { useState } from 'react';
import { Textfield, type TextfieldProps } from '@viraui/react';
import { readNumber } from '../lib/profileForm.ts';

/**
 * A number with its limits. What is typed stays as it is until the field is left («3» may be on its way to «30», «1.2» to
 * «1.200»); then the field shows the number read in it, the one `onNumber` got at the last key (undefined: none)
 */
export function NumberText({ value, limits, onNumber, ...props }: Omit<TextfieldProps, 'value'> & {
  value: number | undefined;
  limits: { min: number; max: number };
  onNumber: (n: number | undefined) => void;
}) {
  const [typed, setTyped] = useState<string>();
  return (
    <Textfield inputMode="decimal" fullWidth {...props} value={typed ?? value ?? ''} onBlur={() => setTyped(undefined)}
      onValueChange={(text) => {
        setTyped(text);
        const n = readNumber(text, limits);
        if (n !== null) onNumber(n);
      }} />
  );
}
