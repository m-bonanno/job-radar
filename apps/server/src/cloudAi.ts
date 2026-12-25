import { createHash } from 'node:crypto';
import {
  CLOUD_PROVIDERS, cloudModel, costOf, lowBalance, PROVIDER, type CloudBalance, type CloudLimit, type CloudProvider, type HouseholdAi,
  type ProfileAi,
} from '../../../shared/cloudAi.ts';
import type { CloudAiStatus } from '../../../shared/types.ts';
import { CLOUD_REFUSED, CloudBusyError, CloudKeyError, CloudRequestError } from './aiErrors.ts';
import { askClaude, claude, type CloudAnswer, type CloudQuestion } from './claude.ts';
import { askDeepSeek, deepSeekBalance } from './deepseek.ts';
import {
  addAiUsage, aiUsageOf, checkRoom, householdAiRow, householdGranted, householdGrants, householdLimit, householdLimits, ownLimit,
  profileAiRow, profileAiRows, setProfileAiProblem, type ProfileAiRow,
} from './db.ts';
import { log } from './log.ts';
import { open } from './secretBox.ts';
import { localDay } from './time.ts';

// A profile that chose the AI on the internet (#17): where its AI requests go (Claude or DeepSeek, #187), whether
// they can go now, and what they cost. Without a choice a profile uses the AI on this computer and nothing here is
// involved. Its key is its own, or the household's (#133): set by an admin, for the profiles the admin lets use it.

/** Where a profile's AI requests go */
export interface CloudRoute {
  profileId: string;
  provider: CloudProvider;
  model: string;
  key: string;
}

/** After the key, the credit or the model failed, the profile's work waits this long before one more try */
export const KEY_PAUSE_MS = 30 * 60_000;

/** After the company was busy or out of reach, the profile's work waits this long */
export const BUSY_PAUSE_MS = 5 * 60_000;

const KEY_LOST = 'La chiave salvata non si può leggere su questo computer: inseriscila di nuovo';
const HOUSEHOLD_KEY_LOST = 'La chiave di casa non si può leggere su questo computer: chi gestisce Job Radar la deve inserire di nuovo in Impostazioni';

/** Until when each profile's work waits because its company was busy (in memory: a restart tries again at once) */
const busyUntil = new Map<string, number>();

/** The profile chose the AI on the internet (whether or not it works now) */
export const usesCloud = (profileId: string): boolean => profileAiRow(profileId) !== undefined;

/** The company of the profile's AI on the internet, as a sentence names it («Anthropic», «DeepSeek») */
export function cloudCompany(profileId: string): string {
  const provider = profileAiRow(profileId)?.provider;
  return provider && provider in PROVIDER ? PROVIDER[provider as CloudProvider].company : "L'AI su internet";
}

/** The household's key for a provider, when the profile may use it (undefined: none, not allowed, or unreadable) */
export function householdKeyFor(profileId: string, provider: CloudProvider): string | undefined {
  const row = householdAiRow(provider);
  return row && householdGranted(profileId) ? open(row.key_sealed) : undefined;
}

/** The key a profile's choice goes with: its own, or the household's while it may use it */
const keyOf = (row: ProfileAiRow): string | undefined =>
  (row.key_from === 'household' ? householdKeyFor(row.profile_id, row.provider as CloudProvider) : open(row.key_sealed));

/** Where the profile's AI requests go (undefined: the AI on this computer, or a key that can't be read) */
export function cloudRoute(profileId: string): CloudRoute | undefined {
  const row = profileAiRow(profileId);
  if (!row) return undefined;
  const key = keyOf(row);
  if (key === undefined) return undefined;
  return { profileId, provider: row.provider as CloudProvider, model: row.model, key };
}

/** The company was busy or out of reach for the profile's last request, BUSY_PAUSE_MS ago at most */
export const cloudBusy = (profileId: string, at = Date.now()): boolean => (busyUntil.get(profileId) ?? 0) > at;

/** The first local day of the month of `at` (YYYY-MM-DD): the monthly limits count from it */
export const monthStart = (at: Date): string => `${localDay(at).slice(0, 7)}-01`;

/**
 * The monthly limit that applies to a profile's choice: an admin's on its use of the household's key, the person's
 * own on theirs. What it spent this month counts whichever key it went with (ai_usage doesn't tell them apart)
 */
function limitOf(row: ProfileAiRow, at: Date): CloudLimit {
  const from = row.key_from === 'household' ? 'household' : 'own';
  const monthly = from === 'household' ? householdLimit(row.profile_id) : ownLimit(row.profile_id);
  return { monthly, from, reached: monthly !== null && aiUsageOf(row.profile_id, monthStart(at)).cost >= monthly };
}

/** This month's cost reached the profile's limit: its AI work waits until the 1st, or until the limit is raised */
export function limitReached(profileId: string, at = new Date()): boolean {
  const row = profileAiRow(profileId);
  return row !== undefined && limitOf(row, at).reached;
}

/**
 * Whether the profile's work can go to its AI on the internet now: not when its key can't be read, nor when this
 * month's cost reached its limit, nor for KEY_PAUSE_MS after the key, the credit or the model failed (then one more
 * try: the credit may have been topped up), nor for BUSY_PAUSE_MS after the company was busy
 */
export function cloudReady(profileId: string, at = Date.now()): boolean {
  const row = profileAiRow(profileId);
  if (!row || keyOf(row) === undefined || cloudBusy(profileId, at) || limitOf(row, new Date(at)).reached) return false;
  return !row.problem || !row.problem_at || at - Date.parse(row.problem_at) >= KEY_PAUSE_MS;
}

// ---- DeepSeek's credit, from its own API ------------------------------------------------------------------

/** DeepSeek's credit on each key in use, by a hash of the key (in memory: read again after a restart) */
const balances = new Map<string, CloudBalance>();
const reading = new Map<string, Promise<void>>();
const keyId = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 16);

/** A read that may take long (DeepSeek busy: its retries), waited for `ms` at most: it goes on in the background */
const waitAtMost = (read: Promise<void>, ms: number): Promise<void> =>
  Promise.race([read, new Promise<void>((done) => setTimeout(done, ms).unref())]);

/** The credit last read for a DeepSeek key (undefined: not read yet) */
export const balanceOf = (key: string): CloudBalance | undefined => balances.get(keyId(key));

/** Read a DeepSeek key's credit again when the one known is older than `maxAgeMs` (a failure keeps the one before) */
export function readBalance(key: string, maxAgeMs: number, at = Date.now()): Promise<void> {
  const id = keyId(key);
  const known = balances.get(id);
  if (known && at - Date.parse(known.checkedAt) < maxAgeMs) return Promise.resolve();
  const pending = reading.get(id);
  if (pending) return pending;
  const read = deepSeekBalance(key).then(({ available, amounts }) => {
    balances.set(id, { available, amounts, low: lowBalance(available, amounts), checkedAt: new Date().toISOString() });
  }, (err: unknown) => {
    log(`[ai] DeepSeek credit: ${err instanceof Error ? err.message : err}`);
  }).finally(() => reading.delete(id));
  reading.set(id, read);
  return read;
}

/**
 * The DeepSeek keys in use: the household's (with who uses it) and each profile's own, with a name for Stato and
 * the warnings («la chiave di casa», «la chiave di Alex …Wxyz»)
 */
export function deepSeekKeys(names: ReadonlyMap<string, string>): { key: string; hint: string; whose: string }[] {
  const keys: { key: string; hint: string; whose: string }[] = [];
  const household = householdAiRow('deepseek');
  const sealed = household ? open(household.key_sealed) : undefined;
  if (household && sealed) keys.push({ key: sealed, hint: household.key_hint, whose: 'di casa' });
  for (const row of profileAiRows()) {
    if (row.provider !== 'deepseek' || row.key_from === 'household') continue;
    const key = open(row.key_sealed);
    if (key) keys.push({ key, hint: row.key_hint, whose: `di ${names.get(row.profile_id) ?? 'un profilo'}` });
  }
  return keys;
}

/** The credit of a profile's DeepSeek key as last read (null: Claude, an unreadable key, or not read yet) */
function balanceFor(row: ProfileAiRow): CloudBalance | null {
  if (row.provider !== 'deepseek') return null;
  const key = keyOf(row);
  return key ? balanceOf(key) ?? null : null;
}

/** Read again the credit of a profile's DeepSeek key, when older than `maxAgeMs`, waiting `waitMs` at most */
export async function readProfileBalance(profileId: string, maxAgeMs: number, waitMs: number): Promise<void> {
  const row = profileAiRow(profileId);
  const key = row?.provider === 'deepseek' ? keyOf(row) : undefined;
  if (key) await waitAtMost(readBalance(key, maxAgeMs), waitMs);
}

/** What Profilo shows of a profile's AI: never the key, only its last characters */
export function profileAiView(profileId: string, at = new Date()): ProfileAi {
  const row = profileAiRow(profileId);
  const fromHousehold = row?.key_from === 'household';
  return {
    cloud: row
      ? {
          provider: row.provider as CloudProvider,
          model: row.model,
          keyFrom: fromHousehold ? 'household' : 'own',
          keyHint: fromHousehold ? householdAiRow(row.provider)?.key_hint ?? '' : row.key_hint,
          problem: keyOf(row) === undefined ? (fromHousehold ? HOUSEHOLD_KEY_LOST : KEY_LOST) : row.problem,
          limit: limitOf(row, at),
          balance: balanceFor(row),
        }
      : null,
    household: householdGranted(profileId) ? CLOUD_PROVIDERS.filter((p) => householdAiRow(p) !== undefined) : [],
    usage: { month: aiUsageOf(profileId, monthStart(at)), total: aiUsageOf(profileId) },
  };
}

/** Impostazioni → «AI su internet»: the household's keys (never themselves) and every profile, by name, with its leave */
export function householdAiView(profiles: readonly { id: string; name: string }[], at = new Date()): HouseholdAi {
  const grants = householdGrants();
  const limits = householdLimits();
  return {
    keys: CLOUD_PROVIDERS.flatMap((provider) => {
      const row = householdAiRow(provider);
      const key = row ? open(row.key_sealed) : undefined;
      return row
        ? [{ provider, keyHint: row.key_hint, problem: key === undefined ? HOUSEHOLD_KEY_LOST : null, balance: provider === 'deepseek' && key ? balanceOf(key) ?? null : null }]
        : [];
    }),
    profiles: profiles.map((p) => {
      const row = profileAiRow(p.id);
      return {
        id: p.id, name: p.name, granted: grants.has(p.id), using: row?.key_from === 'household' ? row.provider as CloudProvider : null,
        monthlyLimit: limits.get(p.id) ?? null, spent: aiUsageOf(p.id, monthStart(at)).cost,
      };
    }),
  };
}

/** Read again the credit of the household's DeepSeek key, when older than `maxAgeMs`, waiting `waitMs` at most */
export async function readHouseholdBalance(maxAgeMs: number, waitMs: number): Promise<void> {
  const row = householdAiRow('deepseek');
  const key = row ? open(row.key_sealed) : undefined;
  if (key) await waitAtMost(readBalance(key, maxAgeMs), waitMs);
}

/** The profiles that use the AI on the internet, for Stato */
export function cloudAiStatus(profiles: readonly { id: string; name: string }[], at = new Date()): CloudAiStatus[] {
  return profiles.flatMap((p) => {
    const { cloud, usage } = profileAiView(p.id, at);
    return cloud
      ? [{
          profileId: p.id, name: p.name, model: cloud.model, household: cloud.keyFrom === 'household', ...usage,
          limit: cloud.limit, balance: cloud.balance, problem: cloud.problem,
        }]
      : [];
  });
}

/** The last 4 characters of a key, to recognise it in Profilo */
export const keyHint = (key: string): string => `…${key.slice(-4)}`;

/** The key a request goes with is still the one the profile goes with (not changed nor removed meanwhile) */
export function stillSaved(route: CloudRoute): boolean {
  const row = profileAiRow(route.profileId);
  return row !== undefined && keyOf(row) === route.key;
}

/**
 * One answer from the profile's AI on the internet. Every call is counted with its cost, a refused one too: on a full
 * disk, where it couldn't be, none leaves. A key, credit, model or request error is kept as the profile's problem
 * (cloudReady() pauses its work), the company busy pauses it a few minutes; an answer clears both. What a request with
 * an older key met says nothing about the key saved since, and is not kept.
 */
export async function askCloud(route: CloudRoute, q: Omit<CloudQuestion, 'model'>): Promise<CloudAnswer> {
  checkRoom();
  let answer: CloudAnswer;
  try {
    answer = route.provider === 'deepseek'
      ? await askDeepSeek(route.key, { ...q, model: route.model })
      : await askClaude(claude.client(route.key), { ...q, model: route.model });
  } catch (err) {
    if (stillSaved(route)) {
      if (err instanceof CloudKeyError || err instanceof CloudRequestError) setProfileAiProblem(route.profileId, err.message);
      if (err instanceof CloudBusyError) busyUntil.set(route.profileId, Date.now() + BUSY_PAUSE_MS);
    }
    throw err;
  }
  // A fallback model not in the list (an older Claude) is counted at the chosen model's price; DeepSeek's at the
  // price of the hour
  const at = new Date();
  const cost = answer.attempts.reduce((sum, a) => sum + costOf(cloudModel(a.model) ? a.model : route.model, a.tokens, at), 0);
  addAiUsage(route.profileId, route.model, answer.tokens, cost);
  busyUntil.delete(route.profileId);
  if (stillSaved(route) && profileAiRow(route.profileId)?.problem) setProfileAiProblem(route.profileId, null);
  if (answer.refused) throw new Error(CLOUD_REFUSED);
  return answer;
}
