import { createContext, useContext } from 'react';
import { Button, Text } from '@viraui/react';
import { Folded } from './Folded.tsx';
import { PageLink } from './PageLink.tsx';
import { SEE_STATO } from '../../../../shared/activity.ts';
import type { ActionMessage } from '../hooks/useAction.ts';
import { TAB_LABEL } from '../lib/nav.ts';

/** Opens Stato at its «AI», after asking about edits not saved yet (App) */
export const OpenStatoContext = createContext<() => void>(() => {});

/** «… controlla in Stato»: the page's name opens it */
function SeeStato({ text }: { text: string }) {
  const open = useContext(OpenStatoContext);
  return (
    <>
      {text.slice(0, -TAB_LABEL.status.length)}
      <PageLink tab="status" section="ai" go={open}>{TAB_LABEL.status}</PageLink>
    </>
  );
}

/**
 * Live region for the result of an action (always rendered so screen readers announce changes). A failure's error as
 * it came (Telegram's answer, the AI's) stays folded under «Dettagli tecnici», for whoever reports it.
 */
export function StatusText({ msg, className }: { msg?: ActionMessage; className?: string }) {
  return (
    <>
      <span role="status" className={`status-text ${msg?.ok === false ? 'bad' : ''} ${className ?? ''}`}>
        {msg?.text.endsWith(SEE_STATO) ? <SeeStato text={msg.text} /> : msg?.text}
      </span>
      {msg?.detail && <TechDetails text={msg.detail} />}
    </>
  );
}

/** In place of a page until its data comes: that it is loading, or why it didn't come and the way to ask again */
export function Loading({ error, onRetry }: { error?: string; onRetry: () => void }) {
  if (!error) return <p className="empty">Caricamento…</p>;
  return (
    <div className="banner" role="alert">
      <span>{error}</span>
      <Button variant="secondary" onClick={onRetry}>Riprova</Button>
    </div>
  );
}

/** «Dettagli tecnici»: an error as it came, folded */
export function TechDetails({ text }: { text: string }) {
  return (
    <Folded quiet title="Dettagli tecnici">
      <Text size="xs" tone="muted" family="mono" whiteSpace="pre-wrap">{text}</Text>
    </Folded>
  );
}
