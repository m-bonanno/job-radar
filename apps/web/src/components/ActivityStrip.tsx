import { useEffect, useRef, useState } from 'react';
import { activityLine, type ActivityLine } from '../../../../shared/activity.ts';
import type { Activity, AiSetup } from '../api.ts';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { clock } from '../lib/format.ts';

/** Screen readers hear a change of phase, not every posting: at most one sentence every 30 seconds */
const ANNOUNCE_GAP_MS = 30_000;

function announcement(prev: Activity['queue']['phase'] | undefined, a: Activity, setup: AiSetup | null): string | null {
  const q = a.queue;
  if (q.phase === prev) return null;
  // Still to install: the line says so, it is no news that it doesn't answer
  if (q.phase === 'llm-down') return setup ? null : "L'AI non risponde: riprovo da solo.";
  if (q.phase === 'working' && prev === 'llm-down') return "L'AI è tornata a funzionare.";
  if (q.phase === 'working' && q.total >= 5) return `L'AI ha iniziato a valutare ${q.total} annunci.`;
  if (q.phase === 'done' && q.done >= 5) return `L'AI ha finito: ${q.done} annunci valutati.`;
  return null;
}

/**
 * The strip under the header: what Job Radar is doing in the background, in one line, with a bar while
 * the AI works through a round of postings. Always the same height (the page never moves). A click opens what the
 * line is about, given its id (`onOpen`; `openName` names that place for screen readers: «Stato», or where a step is
 * taken); not for a member of the household, who has neither «Stato» nor Impostazioni: then it is only a line to read,
 * which names who can fix what the member can't (`manage`). `setup`: the AI still to install (llm.setup).
 */
export function ActivityStrip({ activity, live, setup = null, manage = true, onOpen, openName }: {
  activity?: Activity; live: boolean; setup?: AiSetup | null; manage?: boolean;
  onOpen?: (line: ActivityLine['id']) => void; openName?: (line: ActivityLine['id']) => string;
}) {
  // "Connessione persa" only after the page was connected once (not while it is still opening)
  const seen = useRef(false);
  if (activity) seen.current = true;
  const line: ActivityLine | null = activityLine(activity, live || !seen.current, SOURCE_LABEL, clock, setup, manage);

  // The percentage never goes back while the AI works through a round (new postings would make it dip); a
  // "Fatto" 100% isn't held, so work coming back in the same round shows its real progress
  const held = useRef<{ round: string | null; max: number }>({ round: null, max: 0 });
  let percent = line?.percent ?? null;
  if (percent !== null && activity?.queue.phase === 'working') {
    const round = activity.queue.startedAt;
    if (held.current.round === round) percent = Math.max(percent, held.current.max);
    held.current = { round, max: percent };
  } else if (activity?.queue.phase !== 'working') {
    held.current = { round: null, max: 0 };
  }

  const [said, setSaid] = useState('');
  const last = useRef<{ phase?: Activity['queue']['phase']; at: number }>({ at: 0 });
  useEffect(() => {
    if (!activity) return;
    const text = announcement(last.current.phase, activity, setup);
    const now = Date.now();
    if (text && now - last.current.at >= ANNOUNCE_GAP_MS) {
      setSaid(text);
      last.current.at = now;
    }
    last.current.phase = activity.queue.phase;
  }, [activity, setup]);

  const inside = line && (
    <>
      <span className={`activity-dot${line.pulse ? ' pulse' : ''}`} aria-hidden="true" />
      <span className="activity-text">
        <span className="long">{line.text}</span>
        <span className="short">{line.short}</span>
        {onOpen && <span className="sr-only">, apri {openName?.(line.id) ?? (line.tone === 'setup' ? 'Impostazioni' : 'Stato')}</span>}
      </span>
      {percent !== null && (
        <>
          <span className="activity-bar" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
          <span className="activity-pct" aria-hidden="true">{percent}%</span>
        </>
      )}
      {onOpen && <span className="activity-chevron" aria-hidden="true">›</span>}
    </>
  );
  return (
    // In the desktop app's window the strip's sides move the window like the header; its button doesn't (shell.css
    // gives the strip a surface of its own, so it doesn't read as title bar)
    <div className="activity" data-tauri-drag-region="">
      {line && (onOpen ? (
        // Named by the words on screen (the long or the short line, the other one is hidden), so a voice
        // command that says what it sees reaches it
        <button type="button" className={`activity-inner tone-${line.tone}`} onClick={() => onOpen(line.id)}>{inside}</button>
      ) : (
        <div className={`activity-inner tone-${line.tone}`} data-tauri-drag-region="deep">{inside}</div>
      ))}
      <span className="sr-only" role="status">{said}</span>
    </div>
  );
}
