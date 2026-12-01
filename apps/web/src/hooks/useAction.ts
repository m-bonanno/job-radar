import { useCallback, useEffect, useRef, useState } from 'react';

export interface ActionMessage {
  ok: boolean;
  text: string;
}

/**
 * Runs one async action at a time: a busy flag (no double-fires), plus the result
 * message or the error. Pass `clearAfter` (ms) to hide the message after a while.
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
      try {
        const text = await fn();
        if (text) setMsg({ ok: true, text });
      } catch (err) {
        setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
      } finally {
        running.current = false;
        setBusy(false);
        if (clearAfter) timer.current = window.setTimeout(() => setMsg(undefined), clearAfter);
      }
    },
    [clearAfter],
  );

  const clear = useCallback(() => setMsg(undefined), []);
  return { busy, msg, run, clear };
}
