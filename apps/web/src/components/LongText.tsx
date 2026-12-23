import type { ComponentProps } from 'react';
import { Textarea } from '@viraui/react';

/** A text of several lines: ViraUI's Textarea, saying its new text like Textfield does (its onChange is typed for two elements at once) */
export function LongText({ onValueChange, ...props }: Omit<ComponentProps<typeof Textarea>, 'onChange'> & { onValueChange: (text: string) => void }) {
  return <Textarea resize="vertical" {...props} onChange={(e: { target: EventTarget }) => onValueChange((e.target as HTMLTextAreaElement).value)} />;
}
