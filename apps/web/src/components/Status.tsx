import type { ActionMessage } from '../hooks/useAction.ts';

/**
 * Live region for the result of an action (always rendered so screen readers announce changes). A failure's error as
 * it came (Telegram's answer, the AI's) stays folded under «Dettagli tecnici», for whoever reports it.
 */
export function StatusText({ msg, className }: { msg?: ActionMessage; className?: string }) {
  return (
    <>
      <span role="status" className={`status-text ${msg?.ok === false ? 'bad' : ''} ${className ?? ''}`}>
        {msg?.text}
      </span>
      {msg?.detail && <TechDetails text={msg.detail} />}
    </>
  );
}

/** «Dettagli tecnici»: an error as it came, folded */
export function TechDetails({ text }: { text: string }) {
  return (
    <details className="tech-details small">
      <summary>Dettagli tecnici</summary>
      <code>{text}</code>
    </details>
  );
}
