import { useId } from 'react';
import { Field } from '@base-ui/react/field';
import { Checkbox, type CheckboxProps } from '@viraui/react';

/**
 * ViraUI's checkbox with its label, for a choice that waits for «Salva» (one that acts at once is a Switch).
 * The padding gives back the space ViraUI trims around the text, and makes it easier to tap. Its name is the label
 * alone: ViraUI puts the description inside the label too, so a screen reader would say it twice
 */
export function Check({ label, ...props }: Omit<CheckboxProps, 'size'>) {
  const id = useId();
  return (
    <Field.Root>
      <Checkbox size="m" vPadding="xs" aria-labelledby={id} label={<span id={id}>{label}</span>} {...props} />
    </Field.Root>
  );
}
