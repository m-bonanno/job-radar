import type { ActionMessage } from '../hooks/useAction.ts';

/** Live region for the result of an action (always rendered so screen readers announce changes) */
export function StatusText({ msg, className }: { msg?: ActionMessage; className?: string }) {
  return (
    <span role="status" className={`status-text ${msg?.ok === false ? 'bad' : ''} ${className ?? ''}`}>
      {msg?.text}
    </span>
  );
}
