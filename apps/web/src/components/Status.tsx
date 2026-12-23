import { createContext, useContext, type ComponentProps } from 'react';
import { Button, Text } from '@viraui/react';
import { Folded } from './Folded.tsx';
import { PageLink } from './PageLink.tsx';
import { Blank, Item, Notice } from './Section.tsx';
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
export function StatusText({ msg, heard = false, size = 's', saved = false }: {
  msg?: ActionMessage;
  /** Only for screen readers: what it says is on screen already */
  heard?: boolean;
  size?: 's' | 'm';
  /** What a whole page was waiting for: in green, with its tick */
  saved?: boolean;
}) {
  const color = msg?.ok === false ? 'var(--bad)' : saved ? 'var(--good)' : undefined;
  return (
    <>
      <Text role="status" className={heard ? 'status-text heard' : 'status-text'} size={size} color={color} tone={color ? undefined : 'muted'}
        weight={saved ? 'semibold' : undefined}>
        {saved && <span aria-hidden="true">✓ </span>}
        {msg?.text.endsWith(SEE_STATO) ? <SeeStato text={msg.text} /> : msg?.text}
      </Text>
      {msg?.detail && <TechDetails text={msg.detail} />}
    </>
  );
}

/** What is on its way, in the middle of its place */
export function Waiting({ text = 'Caricamento…', ...stack }: { text?: string } & ComponentProps<typeof Blank>) {
  return <Blank className="waiting" {...stack}><Text tone="muted">{text}</Text></Blank>;
}

/** In place of a page until its data comes: that it is loading, or why it didn't come and the way to ask again */
export function Loading({ error, onRetry }: { error?: string; onRetry: () => void }) {
  if (!error) return <Waiting />;
  return (
    <Notice tone="bad" role="alert">
      <Item actions={<Button variant="secondary" onClick={onRetry}>Riprova</Button>}><Text>{error}</Text></Item>
    </Notice>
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
