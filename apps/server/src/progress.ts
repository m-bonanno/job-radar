import type { ActivityQueue } from '../../../shared/types.ts';

// Accounting of the AI's rounds of work, for the progress bar (no side effects: unit tested).
//
// A round starts when postings are ready to be evaluated and ends when nothing ready is left and nothing
// comes back soon. Its size is what was evaluated plus what is ready plus what comes back within
// minutes: a posting put aside for a short while stays in the round (no fake progress, no restart),
// one put aside for hours leaves it (the bar moves on instead of waiting at 98%).

/** A round stays "done" this long, so a quick follow-up continues it instead of starting a new one */
export const LINGER_MS = 60_000;
/** Postings coming back within this time still count in the round */
export const SOON_MS = 15 * 60_000;
/** Durations kept for the time estimate */
const SAMPLES = 15;

export interface Round {
  startedAt: number;
  done: number;
  /** Since when nothing was ready (null: work is ready) */
  emptySince: number | null;
}

/** The queue as the database sees it: ready now, and waiting but coming back within SOON_MS */
export interface QueueCounts {
  ready: number;
  soon: number;
}

/** The round after looking at the queue: started, kept or closed */
export function reconcile(round: Round | null, q: QueueCounts, now: number): Round | null {
  if (!round) return q.ready > 0 ? { startedAt: now, done: 0, emptySince: null } : null;
  if (q.ready > 0) return round.emptySince === null ? round : { ...round, emptySince: null };
  const emptySince = round.emptySince ?? now;
  if (q.soon > 0 || now - emptySince < LINGER_MS) return round.emptySince === emptySince ? round : { ...round, emptySince };
  return null;
}

/** Median time per posting times the ready ones; null with fewer than 3 samples */
export function estimateMs(samples: number[], ready: number): number | null {
  if (samples.length < 3 || ready === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round(median * ready);
}

/** Keeps the latest SAMPLES durations (the median ignores the slow first one after the model reloads) */
export function addSample(samples: number[], ms: number): number[] {
  return [...samples, ms].slice(-SAMPLES);
}

/** The durations saved before a restart (JSON in the settings); anything unreadable is dropped */
export function parseSamples(json: string | undefined): number[] {
  try {
    const list: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(list) ? list.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0).slice(-SAMPLES) : [];
  } catch {
    return [];
  }
}

export function queueView(round: Round | null, q: QueueCounts, llmDown: boolean, samples: number[]): ActivityQueue {
  if (!round) return { phase: 'idle', startedAt: null, done: 0, total: 0, ready: q.ready, etaMs: null };
  const total = round.done + q.ready + q.soon;
  const phase = q.ready > 0 ? (llmDown ? 'llm-down' : 'working') : q.soon > 0 ? 'waiting' : 'done';
  return {
    phase,
    startedAt: new Date(round.startedAt).toISOString(),
    done: round.done,
    total,
    ready: q.ready,
    etaMs: phase === 'working' ? estimateMs(samples, q.ready) : null,
  };
}
