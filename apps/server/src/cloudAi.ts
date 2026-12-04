import { cloudModel, costOf, type CloudProvider, type ProfileAi } from '../../../shared/cloudAi.ts';
import type { CloudAiStatus } from '../../../shared/types.ts';
import { CloudBusyError, CloudKeyError, CloudRequestError } from './aiErrors.ts';
import { askClaude, claude, type ClaudeAnswer, type ClaudeQuestion } from './claude.ts';
import { addAiUsage, aiUsageOf, profileAiRow, setProfileAiProblem } from './db.ts';
import { open } from './secretBox.ts';
import { localDay } from './time.ts';

// A profile that chose the AI on the internet (#17): where its AI requests go, whether they can go now, and what
// they cost. Without a choice a profile uses the AI on this computer and nothing here is involved.

/** Where a profile's AI requests go */
export interface CloudRoute {
  profileId: string;
  provider: CloudProvider;
  model: string;
  key: string;
}

/** After the key, the credit or the model failed, the profile's work waits this long before one more try */
export const KEY_PAUSE_MS = 30 * 60_000;

/** After Anthropic was busy or out of reach, the profile's work waits this long */
export const BUSY_PAUSE_MS = 5 * 60_000;

const KEY_LOST = 'La chiave salvata non si può leggere su questo computer: inseriscila di nuovo';

/** Until when each profile's work waits because Anthropic was busy (in memory: a restart tries again at once) */
const busyUntil = new Map<string, number>();

/** The profile chose the AI on the internet (whether or not it works now) */
export const usesCloud = (profileId: string): boolean => profileAiRow(profileId) !== undefined;

/** Where the profile's AI requests go (undefined: the AI on this computer, or a key that can't be read) */
export function cloudRoute(profileId: string): CloudRoute | undefined {
  const row = profileAiRow(profileId);
  if (!row) return undefined;
  const key = open(row.key_sealed);
  if (key === undefined) return undefined;
  return { profileId, provider: row.provider as CloudProvider, model: row.model, key };
}

/** Anthropic was busy or out of reach for the profile's last request, BUSY_PAUSE_MS ago at most */
export const cloudBusy = (profileId: string, at = Date.now()): boolean => (busyUntil.get(profileId) ?? 0) > at;

/**
 * Whether the profile's work can go to its AI on the internet now: not when its key can't be read, nor for
 * KEY_PAUSE_MS after the key, the credit or the model failed (then one more try: the credit may have been topped up),
 * nor for BUSY_PAUSE_MS after Anthropic was busy
 */
export function cloudReady(profileId: string, at = Date.now()): boolean {
  const row = profileAiRow(profileId);
  if (!row || open(row.key_sealed) === undefined || cloudBusy(profileId, at)) return false;
  return !row.problem || !row.problem_at || at - Date.parse(row.problem_at) >= KEY_PAUSE_MS;
}

/** What Profilo shows of a profile's AI: never the key, only its last characters */
export function profileAiView(profileId: string, at = new Date()): ProfileAi {
  const row = profileAiRow(profileId);
  const monthStart = `${localDay(at).slice(0, 7)}-01`;
  return {
    cloud: row
      ? {
          provider: row.provider as CloudProvider,
          model: row.model,
          keyHint: row.key_hint,
          problem: open(row.key_sealed) === undefined ? KEY_LOST : row.problem,
        }
      : null,
    usage: { month: aiUsageOf(profileId, monthStart), total: aiUsageOf(profileId) },
  };
}

/** The profiles that use the AI on the internet, for Stato */
export function cloudAiStatus(profiles: readonly { id: string; name: string }[], at = new Date()): CloudAiStatus[] {
  return profiles.flatMap((p) => {
    const { cloud, usage } = profileAiView(p.id, at);
    return cloud ? [{ profileId: p.id, name: p.name, model: cloud.model, ...usage, problem: cloud.problem }] : [];
  });
}

/** The last 4 characters of a key, to recognise it in Profilo */
export const keyHint = (key: string): string => `…${key.slice(-4)}`;

/** The key a request went with is still the one saved for the profile (not changed nor removed meanwhile) */
function stillSaved(route: CloudRoute): boolean {
  const row = profileAiRow(route.profileId);
  return row !== undefined && open(row.key_sealed) === route.key;
}

/**
 * One answer from the profile's AI on the internet. Every call is counted with its cost, a refused one too. A key,
 * credit, model or request error is kept as the profile's problem (cloudReady() pauses its work), Anthropic busy
 * pauses it a few minutes; an answer clears both. What a request with an older key met says nothing about the key
 * saved since, and is not kept.
 */
export async function askCloud(route: CloudRoute, q: Omit<ClaudeQuestion, 'model'>): Promise<ClaudeAnswer> {
  let answer: ClaudeAnswer;
  try {
    answer = await askClaude(claude.client(route.key), { ...q, model: route.model });
  } catch (err) {
    if (stillSaved(route)) {
      if (err instanceof CloudKeyError || err instanceof CloudRequestError) setProfileAiProblem(route.profileId, err.message);
      if (err instanceof CloudBusyError) busyUntil.set(route.profileId, Date.now() + BUSY_PAUSE_MS);
    }
    throw err;
  }
  // A fallback model not in the list (an older Claude) is counted at the chosen model's price
  const cost = answer.attempts.reduce((sum, a) => sum + costOf(cloudModel(a.model) ? a.model : route.model, a.tokens), 0);
  addAiUsage(route.profileId, route.model, answer.tokens, cost);
  busyUntil.delete(route.profileId);
  if (stillSaved(route) && profileAiRow(route.profileId)?.problem) setProfileAiProblem(route.profileId, null);
  if (answer.refused) throw new Error('Claude non ha voluto rispondere su questo annuncio');
  return answer;
}
