import type { SourceId } from '../types.ts';
import { now } from './clock.ts';
import { db } from './connection.ts';

// How each job source's last searches went, for «Stato» and the health checks

/**
 * One search run of a source. `ok`: at least one of its searches answered (then last_ok_at moves on, even when
 * others failed); `error`: what failed in the run, if anything. A run that worked with some errors is "partial":
 * last_ok_at equals last_run_at and last_error is set.
 */
export function recordSourceRun(source: SourceId, run: { found: number; fresh: number; ok: boolean; error?: string }): void {
  const t = now();
  const { found, fresh, ok, error } = run;
  db.prepare(
    `INSERT INTO source_status (source, last_run_at, last_ok_at, last_error, last_found, last_new, zero_runs)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source) DO UPDATE SET
       last_run_at = excluded.last_run_at,
       last_ok_at  = COALESCE(excluded.last_ok_at, source_status.last_ok_at),
       last_error  = excluded.last_error,
       last_found  = excluded.last_found,
       last_new    = excluded.last_new,
       zero_runs   = CASE WHEN excluded.last_ok_at IS NOT NULL AND excluded.last_found = 0
                          THEN source_status.zero_runs + 1 ELSE 0 END`,
  ).run(source, t, ok ? t : null, error ?? null, found, fresh, ok && found === 0 ? 1 : 0);
}

export interface SourceStatusRow {
  source: SourceId;
  last_run_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  last_found: number | null;
  last_new: number | null;
  zero_runs: number;
}

export function sourceStatuses(): SourceStatusRow[] {
  return db.prepare('SELECT * FROM source_status').all() as unknown as SourceStatusRow[];
}
