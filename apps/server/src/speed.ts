import { getSetting, setSetting } from './db.ts';
import { addSample, estimateMs } from './progress.ts';

// How long the AI on this computer takes for a posting with the model in use (#370): first an invented posting's time
// (trial.ts), then the real ones'. Kept for one model at a time: another one is timed again.

interface Speed {
  model: string;
  /** The latest postings' times, ms */
  ms: number[];
  /** With Job Radar's own AI (engine.ts): the processor alone did it sooner than the graphics card, or the card didn't work */
  processor?: boolean;
}

const KEY = 'llm:speed';

function saved(model: string): Speed | undefined {
  const speed = JSON.parse(getSetting(KEY) ?? 'null') as Speed | null;
  return speed?.model === model ? speed : undefined;
}

/** Median time per posting with this model; null while not known */
export const msPerPosting = (model: string): number | null => estimateMs(saved(model)?.ms ?? [], 1);

/** Whether this model goes on the processor alone */
export const onProcessor = (model: string): boolean => saved(model)?.processor === true;

/** The invented posting's time: it counts as three, as many as an estimate takes, until the real ones outnumber it */
export const setSpeed = (model: string, ms: number, processor: boolean): void =>
  setSetting(KEY, JSON.stringify({ model, ms: [ms, ms, ms], processor } satisfies Speed));

/** A real posting's time */
export function noteSpeed(model: string, ms: number): void {
  const speed = saved(model) ?? { model, ms: [] };
  setSetting(KEY, JSON.stringify({ ...speed, ms: addSample(speed.ms, ms) } satisfies Speed));
}
