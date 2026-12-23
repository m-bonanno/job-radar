import { activityLines, noSourceLine, type ActivityLine } from '../../../../shared/activity.ts';
import type { Activity, AiSetup } from '../api.ts';
import { SOURCE_LABEL } from './constants.ts';
import { clock } from './format.ts';
import type { Trouble } from './nav.ts';

// What Job Radar is doing, as the icon beside the bell shows it (#336): its look, its name, how full its ring is, what
// screen readers hear and the lines of its panel. No DOM here: tested in Node.

/** bad: it doesn't work (red); todo: a step to take (amber); busy: at work; ok: all is well, or nothing to say yet */
export type StatusLook = 'bad' | 'todo' | 'busy' | 'ok';

/** `line`: the most important thing going on (activityLine). `trouble`: a step nobody shows elsewhere (troubleOf) */
export function statusIcon({ line, trouble, newer = false }: { line: ActivityLine | null; trouble: Trouble | null; newer?: boolean }): {
  look: StatusLook; name: string;
} {
  const bad = line?.tone === 'bad' || line?.tone === 'offline';
  // Said even while the AI works: nothing else in the header does
  const words = !bad && trouble === 'nosource' ? noSourceLine().short : line?.short;
  return {
    look: bad ? 'bad' : trouble ? 'todo' : line?.tone === 'busy' ? 'busy' : 'ok',
    name: `Stato${words ? `: ${words}` : ''}${newer ? ", c'è una nuova versione" : ''}`,
  };
}

/** The panel's lines: everything going on, after the sources all off when that is what the icon is about */
export function statusLines(a: Activity | undefined, connected: boolean, setup: AiSetup | null, manage: boolean, trouble: Trouble | null): ActivityLine[] {
  const lines = activityLines(a, connected, SOURCE_LABEL, clock, setup, manage);
  return connected && trouble === 'nosource' && !lines.some((l) => l.id === 'nosource') ? [noSourceLine(manage), ...lines] : lines;
}

/** The furthest the ring got in a round of the AI, which its start tells from the next one */
export interface Held { round: string | null; max: number }
export const NOT_HELD: Held = { round: null, max: 0 };

/**
 * How full the ring is: never less than before while the AI works through a round (new postings would make it dip). A
 * «Fatto» at 100% isn't held, so work coming back in the same round shows its real progress
 */
export function heldPercent(before: Held, a: Activity | undefined, percent: number | null): { percent: number | null; held: Held } {
  if (a?.queue.phase !== 'working') return { percent, held: NOT_HELD };
  if (percent === null) return { percent, held: before };
  const round = a.queue.startedAt;
  const max = before.round === round ? Math.max(percent, before.max) : percent;
  return { percent: max, held: { round, max } };
}

/** Screen readers hear a change of phase, not every posting: at most one sentence every 30 seconds */
const SAY_GAP_MS = 30_000;
/** The phase last seen, and when a sentence was last said */
export interface Said { phase?: Activity['queue']['phase']; at: number }

function news(prev: Said['phase'], a: Activity, setup: AiSetup | null): string | null {
  const q = a.queue;
  if (q.phase === prev) return null;
  // Still to install: the line says so, it is no news that it doesn't answer
  if (q.phase === 'llm-down') return setup ? null : "L'AI non risponde: riprovo da solo.";
  if (q.phase === 'working' && prev === 'llm-down') return "L'AI è tornata a funzionare.";
  if (q.phase === 'working' && q.total >= 5) return `L'AI ha iniziato a valutare ${q.total} annunci.`;
  if (q.phase === 'done' && q.done >= 5) return `L'AI ha finito: ${q.done} annunci valutati.`;
  return null;
}

/** The sentence to say now, if any, and what to remember for the next time */
export function announce(last: Said, a: Activity, setup: AiSetup | null, now: number): { say: string | null; last: Said } {
  const text = news(last.phase, a, setup);
  const say = text !== null && now - last.at >= SAY_GAP_MS ? text : null;
  return { say, last: { phase: a.queue.phase, at: say === null ? last.at : now } };
}
