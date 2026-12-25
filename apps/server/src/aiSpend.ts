import { balanceText, dollars, LIMIT_WARN_SHARE, nextMonthText } from '../../../shared/cloudAi.ts';
import type { CloudAiStatus } from '../../../shared/types.ts';
import { balanceOf, cloudAiStatus, deepSeekKeys, readBalance } from './cloudAi.ts';
import { getSetting, setSetting } from './db.ts';
import type { Problem } from './health.ts';
import { log } from './log.ts';
import { esc, sendTelegram } from './telegram.ts';
import { localDay } from './time.ts';

// What the AI on the internet costs, told to whoever manages Job Radar (#17): a profile at 80% of its monthly limit
// and at the limit, once a month each, and a DeepSeek key whose credit is low, once until it is topped up. In the
// technical warnings chat; the limit reached and the low credit show in Stato's problems too, with a key that stopped working.

/** DeepSeek's credit is read again by the health loop when older than this */
const BALANCE_AGE_MS = 60 * 60_000;

/** How far into its limit a profile's month is: 0, 80 (LIMIT_WARN_SHARE) or 100 */
export function spendLevel(spent: number, limit: number | null): 0 | 80 | 100 {
  if (limit === null) return 0;
  if (spent >= limit) return 100;
  return spent >= limit * LIMIT_WARN_SHARE ? 80 : 0;
}

/** Where a profile's limit is raised: the household's in Impostazioni, a person's own in Profilo */
const whereRaised = (c: CloudAiStatus): string =>
  (c.limit.from === 'household' ? 'in Impostazioni → «AI su internet»' : `nel Profilo di ${c.name} → «Quale AI usa»`);

/** The warning for a profile at 80% of its limit or at the limit (Telegram HTML) */
export function spendMessage(c: CloudAiStatus, level: 80 | 100, day: string): string {
  const spent = `${dollars(c.month.cost)} su ${dollars(c.limit.monthly ?? 0)}`;
  const restart = `l'AI riparte ${nextMonthText(day)}, o prima se alzi il limite ${whereRaised(c)}`;
  return level === 100
    ? `⛔ <b>AI su internet: ${esc(c.name)} ha raggiunto il limite di spesa del mese</b>\nSpesi ${spent}. I nuovi annunci di `
      + `${esc(c.name)} aspettano: ${esc(restart)}.`
    : `💸 <b>AI su internet: ${esc(c.name)} ha speso l'80% del limite del mese</b>\nSpesi ${spent}. Al limite i suoi annunci `
      + `aspettano: ${esc(restart)}.`;
}

/** The warning for a DeepSeek key whose credit is low or finished (Telegram HTML) */
export function balanceMessage(whose: string, hint: string, balance: { available: boolean; amounts: { currency: string; total: number }[] }): string {
  return `🪫 <b>Credito DeepSeek ${balance.available ? 'quasi finito' : 'finito'}</b>\nSulla chiave ${esc(whose)} (${esc(hint)}) `
    + `restano ${esc(balanceText(balance.amounts))}. Ricaricalo sulla piattaforma di DeepSeek: quando finisce, i profili che la usano aspettano.`;
}

/**
 * Stato's problems: the profiles at their limit and the DeepSeek keys with little credit (told on Telegram apart), and
 * the profiles whose key, credit or model stopped working
 */
export function aiSpendProblems(profiles: readonly { id: string; name: string }[], at = new Date()): Problem[] {
  const clouds = cloudAiStatus(profiles, at);
  const problems: Problem[] = clouds.filter((c) => c.limit.reached).map((c) => ({
    key: `ai-limit:${c.profileId}`,
    text: `${c.name} ha raggiunto il limite di spesa del mese per l'AI su internet (${dollars(c.limit.monthly ?? 0)}): i suoi annunci `
      + `aspettano. L'AI riparte ${nextMonthText(localDay(at))}, o prima se alzi il limite ${whereRaised(c)}.`,
    telegram: false,
  }));
  for (const c of clouds) {
    // A DeepSeek credit read as finished is said once, below
    if (c.problem && c.balance?.available !== false) {
      problems.push({ key: `ai-key:${c.profileId}`, text: `AI su internet di ${c.name}: ${c.problem}`, telegram: true });
    }
  }
  for (const k of deepSeekKeys(new Map(profiles.map((p) => [p.id, p.name])))) {
    const balance = balanceOf(k.key);
    if (!balance?.low) continue;
    problems.push({
      key: `ai-balance:${k.hint}`,
      text: `Il credito DeepSeek della chiave ${k.whose} (${k.hint}) è ${balance.available ? 'quasi finito' : 'finito'}: restano `
        + `${balanceText(balance.amounts)}. Ricaricalo sulla piattaforma di DeepSeek.`,
      telegram: false,
    });
  }
  return problems;
}

/**
 * Read DeepSeek's credits again (once an hour), then tell what is new in the technical warnings chat (`chatId`;
 * none: only Stato shows it): a profile that passed 80% of its limit or reached it this month, a key whose credit
 * went low. What was told is kept in settings, so each is told once.
 */
export async function tellAiSpend(chatId: string | undefined, profiles: readonly { id: string; name: string }[], at = new Date()): Promise<void> {
  const keys = deepSeekKeys(new Map(profiles.map((p) => [p.id, p.name])));
  for (const k of keys) await readBalance(k.key, BALANCE_AGE_MS, at.getTime());
  if (!chatId) return;
  const day = localDay(at);
  const month = day.slice(0, 7);
  try {
    for (const c of cloudAiStatus(profiles, at)) {
      const level = spendLevel(c.month.cost, c.limit.monthly);
      const [toldMonth, told] = (getSetting(`ai-spend:${c.profileId}`) ?? '').split(':');
      const before = toldMonth === month ? Number(told) : 0;
      if (level === 0 || level <= before) continue;
      await sendTelegram(spendMessage(c, level, day), undefined, chatId);
      setSetting(`ai-spend:${c.profileId}`, `${month}:${level}`);
    }
    for (const k of keys) {
      const balance = balanceOf(k.key);
      if (!balance) continue;
      const setting = `ai-balance:${k.hint}`;
      if (!balance.low) setSetting(setting, '');
      else if (!getSetting(setting)) {
        await sendTelegram(balanceMessage(k.whose, k.hint, balance), undefined, chatId);
        setSetting(setting, at.toISOString());
      }
    }
  } catch (err) {
    log('[health] AI spending warning:', err instanceof Error ? err.message : err);
  }
}
