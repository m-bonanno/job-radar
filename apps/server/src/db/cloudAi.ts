import type { CloudUsage, TokenCount } from '../../../../shared/cloudAi.ts';
import { localDay } from '../time.ts';
import { now } from './clock.ts';
import { db } from './connection.ts';

// The AI on the internet chosen for a profile (profile_ai: no row = the AI on this computer) and the calls made
// to it (ai_usage, per local day, profile and model). The key is stored sealed by secretBox.ts.

export interface ProfileAiRow {
  profile_id: string;
  provider: string;
  model: string;
  key_sealed: string;
  key_hint: string;
  problem: string | null;
  problem_at: string | null;
  updated_at: string;
}

export function profileAiRow(profileId: string): ProfileAiRow | undefined {
  return db.prepare('SELECT * FROM profile_ai WHERE profile_id = ?').get(profileId) as ProfileAiRow | undefined;
}

export function profileAiRows(): ProfileAiRow[] {
  return db.prepare('SELECT * FROM profile_ai').all() as unknown as ProfileAiRow[];
}

/** Choose the AI on the internet for a profile; a new key (sealed) replaces the old one, and any problem is forgotten */
export function saveProfileAi(profileId: string, provider: string, model: string, key?: { sealed: string; hint: string }): void {
  if (key) {
    db.prepare(
      `INSERT INTO profile_ai (profile_id, provider, model, key_sealed, key_hint, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (profile_id) DO UPDATE SET provider = excluded.provider, model = excluded.model, key_sealed = excluded.key_sealed,
         key_hint = excluded.key_hint, problem = NULL, problem_at = NULL, updated_at = excluded.updated_at`,
    ).run(profileId, provider, model, key.sealed, key.hint, now());
  } else {
    db.prepare('UPDATE profile_ai SET model = ?, problem = NULL, problem_at = NULL, updated_at = ? WHERE profile_id = ?')
      .run(model, now(), profileId);
  }
}

/** Back to the AI on this computer: the key is deleted (the counted calls stay, for the totals) */
export function clearProfileAi(profileId: string): void {
  db.prepare('DELETE FROM profile_ai WHERE profile_id = ?').run(profileId);
}

/** Why the key, the credit or the model doesn't work (null: it works again) */
export function setProfileAiProblem(profileId: string, problem: string | null): void {
  db.prepare('UPDATE profile_ai SET problem = ?, problem_at = ? WHERE profile_id = ?')
    .run(problem, problem ? now() : null, profileId);
}

/** One call more to a model for a profile, with its tokens and cost */
export function addAiUsage(profileId: string, model: string, tokens: TokenCount, cost: number, at = new Date()): void {
  db.prepare(
    `INSERT INTO ai_usage (day, profile_id, model, calls, input, output, cache_read, cache_write, cost) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
     ON CONFLICT (day, profile_id, model) DO UPDATE SET calls = calls + 1, input = input + excluded.input,
       output = output + excluded.output, cache_read = cache_read + excluded.cache_read,
       cache_write = cache_write + excluded.cache_write, cost = cost + excluded.cost`,
  ).run(localDay(at), profileId, model, tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite, cost);
}

/** A profile's calls and cost since a local day (YYYY-MM-DD; all of them without one) */
export function aiUsageOf(profileId: string, sinceDay = ''): CloudUsage {
  const row = db.prepare('SELECT COALESCE(SUM(calls), 0) AS calls, COALESCE(SUM(cost), 0) AS cost FROM ai_usage WHERE profile_id = ? AND day >= ?')
    .get(profileId, sinceDay) as { calls: number; cost: number };
  return { calls: row.calls, cost: row.cost };
}
