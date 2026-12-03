import { costOf, type CloudProvider, type ProfileAi } from '../../../shared/cloudAi.ts';
import type { CloudAiStatus } from '../../../shared/types.ts';
import { CloudKeyError } from './aiErrors.ts';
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

const KEY_LOST = 'La chiave salvata non si può leggere su questo computer: inseriscila di nuovo';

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

/**
 * Whether the profile's work can go to its AI on the internet now: not when its key can't be read, nor for
 * KEY_PAUSE_MS after the key, the credit or the model failed (then one more try: the credit may have been topped up)
 */
export function cloudReady(profileId: string, at = Date.now()): boolean {
  const row = profileAiRow(profileId);
  if (!row || open(row.key_sealed) === undefined) return false;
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

/**
 * One answer from the profile's AI on the internet. Every call is counted with its cost, a refused one too. A key,
 * credit or model error is kept as the profile's problem (cloudReady() pauses its work); an answer clears it.
 */
export async function askCloud(route: CloudRoute, q: Omit<ClaudeQuestion, 'model'>): Promise<ClaudeAnswer> {
  let answer: ClaudeAnswer;
  try {
    answer = await askClaude(claude.client(route.key), { ...q, model: route.model });
  } catch (err) {
    if (err instanceof CloudKeyError) setProfileAiProblem(route.profileId, err.message);
    throw err;
  }
  addAiUsage(route.profileId, route.model, answer.tokens, costOf(route.model, answer.tokens));
  if (profileAiRow(route.profileId)?.problem) setProfileAiProblem(route.profileId, null);
  if (answer.refused) throw new Error('Claude non ha voluto rispondere su questo annuncio');
  return answer;
}
