import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFailure } from '../api.ts';

export interface ActionMessage {
  ok: boolean;
  text: string;
  /** A failure's error as it came (ApiFailure), behind «Dettagli tecnici» */
  detail?: string;
  /** Not a failure: the demo says what it can't do */
  note?: boolean;
}

/** The error as it came, when the failure carries one apart from its plain sentence */
const detailOf = (err: unknown): string | undefined =>
  (err instanceof Error && 'detail' in err && typeof err.detail === 'string' ? err.detail : undefined);

/** 501, which only the demo on the project's page answers (site/server.ts) */
export const notHere = (err: unknown): boolean => err instanceof ApiFailure && err.status === 501;

/**
 * How long a message stays: a good result goes after `clearAfter` (ms), when given; an error stays until the next
 * try, so a long one («CV salvato, ma non contiene testo leggibile…») can be read to the end (#164)
 */
export const fadesAfter = (msg: ActionMessage | undefined, clearAfter?: number): number | undefined =>
  (msg?.ok ? clearAfter : undefined);

/**
 * Runs one async action at a time: a busy flag (no double-fires), plus the result
 * message or the error. Pass `clearAfter` (ms) to hide a good result after a while (errors stay).
 */
export function useAction(clearAfter?: number) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<ActionMessage>();
  const running = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const run = useCallback(
    async (fn: () => Promise<string | void>) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setMsg(undefined);
      window.clearTimeout(timer.current);
      let result: ActionMessage | undefined;
      try {
        const text = await fn();
        if (text) result = { ok: true, text };
      } catch (err) {
        const detail = detailOf(err);
        result = { ok: false, text: err instanceof Error ? err.message : String(err), ...(detail && { detail }), ...(notHere(err) && { note: true }) };
      } finally {
        running.current = false;
        setBusy(false);
        setMsg(result);
        const fade = fadesAfter(result, clearAfter);
        if (fade) timer.current = window.setTimeout(() => setMsg(undefined), fade);
      }
    },
    [clearAfter],
  );

  const clear = useCallback(() => setMsg(undefined), []);
  return { busy, msg, run, clear };
}
