import {
  balanceText, cloudModel, dollars, MAX_MONTHLY_LIMIT, modelsOf, monthlyEstimate, monthlyLimit, nextMonthText, POSTINGS_PER_DAY, PROVIDER,
  type CloudBalance, type CloudKeyFrom, type CloudLimit, type CloudProvider, type CloudUsage,
} from '../../../../shared/cloudAi.ts';

// «Quale AI usa» in Profilo, «AI su internet» in Stato and in Impostazioni: the words and numbers, kept out of the
// components.

export { dollars } from '../../../../shared/cloudAi.ts';

/** The model's name, or its id when it is no longer in the list */
export const modelName = (id: string): string => cloudModel(id)?.label ?? id;

/** A company's models to choose from, each with what a month of scoring costs */
export const modelOptions = (provider: CloudProvider) => modelsOf(provider).map((m) => ({
  id: m.id,
  label: `${m.label}: circa ${dollars(monthlyEstimate(m.id))} al mese`,
}));

/** Said under the model list: what the estimate counts (DeepSeek's price halves at night and on weekends) */
export function estimateNote(provider: CloudProvider): string {
  const hours = provider === 'deepseek'
    ? ' DeepSeek costa la metà il pomeriggio, la sera e nel fine settimana (prezzo pieno la mattina dei giorni feriali e qualche ora di notte): la stima ne tiene conto.'
    : '';
  return `Stima per ${POSTINGS_PER_DAY} annunci valutati al giorno; dettagli, indirizzi, voti e lettere costano un po' in più.${hours} `
    + 'Il conto vero lo vedi qui sotto e in Stato.';
}

/** The companies as Profilo offers them, with where they are */
export const PROVIDER_CHOICE: Record<CloudProvider, string> = {
  anthropic: 'Claude, di Anthropic (azienda americana)',
  deepseek: 'DeepSeek (azienda cinese, server in Cina)',
};

/** Where the CV and the postings go: «ad Anthropic», «a DeepSeek, su server in Cina» */
export const cloudWhere = (provider: CloudProvider): string =>
  (provider === 'deepseek' ? `${PROVIDER.deepseek.toCompany}, su server in Cina` : PROVIDER[provider].toCompany);

/** A key as typed: null when it looks right (its company checks it before it is saved) */
export function keyError(typed: string, provider: CloudProvider): string | null {
  const key = typed.trim();
  const p = PROVIDER[provider];
  if (!key) return `Incolla la chiave della tua API ${p.company}`;
  if (!p.key.test(key)) return `Non sembra una chiave ${p.company}: inizia con «${p.keyStart}»`;
  return null;
}

/** "Questo mese 120 richieste, circa 1,23 $ (in tutto 300 richieste, 3,10 $)" */
export function usageLine(month: CloudUsage, total: CloudUsage): string {
  if (total.calls === 0) return 'Ancora nessuna richiesta.';
  const part = (u: CloudUsage) => `${u.calls} ${u.calls === 1 ? 'richiesta' : 'richieste'}, circa ${dollars(u.cost)}`;
  return month.calls === total.calls ? `Finora ${part(total)}.` : `Questo mese ${part(month)} (in tutto ${part(total)}).`;
}

/** Asked in Persone before a profile changes hands, when it uses the AI on the internet: it doesn't pass with it */
export function ownerChangeWarning(profile: string, cloud: CloudKeyFrom): string {
  return cloud === 'own'
    ? `Il profilo ${profile} usa l'AI su internet con la chiave della persona di adesso: cambiando persona la chiave viene `
      + "cancellata e il profilo torna all'AI di questo computer."
    : `Il profilo ${profile} usa l'AI su internet con la chiave di casa: cambiando persona torna all'AI di questo computer, `
      + 'finché chi lo riceve non la sceglie di nuovo.';
}

/** Said in Persone when a profile changed hands: the AI on the internet chosen for it doesn't pass with it */
export function ownerSaved(profile: string, aiOff: CloudKeyFrom | undefined): string {
  if (aiOff === 'own') {
    return `Salvato. Il profilo ${profile} usava l'AI su internet con la chiave della persona di prima: la chiave è cancellata, `
      + "e ora valuta l'AI di questo computer.";
  }
  if (aiOff === 'household') {
    return `Salvato. Il profilo ${profile} usava l'AI su internet con la chiave di casa: ora valuta l'AI di questo computer, `
      + 'finché chi lo riceve non la sceglie di nuovo.';
  }
  return 'Salvato.';
}

/** Whose key a profile's AI on the internet goes with, as Profilo says it: "con la chiave …Wxyz" */
export const keyText = (cloud: { keyFrom: CloudKeyFrom; keyHint: string }): string =>
  (cloud.keyFrom === 'household' ? `con la chiave di casa (${cloud.keyHint})` : `con la chiave ${cloud.keyHint}`);

/** "Alex", "Alex e Bea", "Alex, Bea e Cris" */
export function namesText(names: readonly string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
}

/**
 * Asked in Impostazioni before a company's household key goes: the profiles that use it go back to the AI on this
 * computer
 */
export function householdRemoveAsk(using: readonly string[], provider: CloudProvider): { title: string; text: string } {
  const who = using.length === 1 ? `, e il profilo ${using[0]} torna all'AI di questo computer`
    : using.length > 1 ? `, e i profili ${namesText(using)} tornano all'AI di questo computer` : '';
  return { title: `Togliere la chiave di casa per ${PROVIDER[provider].ai}?`, text: `Viene cancellata da questo computer${who}.` };
}

/** Said in Impostazioni when a profile may use the household's keys (one or two), or no longer */
export function grantSaved(profile: string, granted: boolean, wasUsing: boolean, keys = 1): string {
  const them = keys > 1 ? 'le chiavi di casa' : 'la chiave di casa';
  if (granted) return `Il profilo ${profile} ora può scegliere ${them}, in Profilo → AI e voti → «Quale AI usa».`;
  return wasUsing
    ? `Il profilo ${profile} non può più usare ${them}: ora valuta l'AI di questo computer.`
    : `Il profilo ${profile} non può più usare ${them}.`;
}

/** Today on this device, as the server writes days (YYYY-MM-DD) */
export function today(at = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/**
 * The monthly spending limit, as Profilo and Stato say it: none, how much of it this month spent, or reached (then
 * when the AI starts again, and who can raise it)
 */
export function limitLine(limit: CloudLimit, spent: number, day = today()): string {
  const household = limit.from === 'household';
  if (limit.monthly === null) {
    return household ? 'Chi gestisce Job Radar non ha messo un massimo di spesa al mese.' : 'Nessun massimo di spesa al mese.';
  }
  if (limit.reached) {
    return `Raggiunto il massimo del mese: spesi ${dollars(spent)} su ${dollars(limit.monthly)}. I nuovi annunci aspettano: l'AI `
      + `riparte ${nextMonthText(day)}, o prima se ${household ? 'chi gestisce Job Radar alza' : 'alzi'} il massimo.`;
  }
  return `Massimo ${dollars(limit.monthly)} al mese${household ? ', messo da chi gestisce Job Radar' : ''}: finora spesi ${dollars(spent)}.`;
}

/** DeepSeek's credit as its API gave it: "Credito DeepSeek: 4,20 $", with a word when it is low or finished */
export function balanceLine(b: CloudBalance): string {
  if (!b.available) return `Credito DeepSeek finito (${balanceText(b.amounts)}): ricaricalo sulla piattaforma di DeepSeek.`;
  const line = `Credito DeepSeek: ${balanceText(b.amounts)}.`;
  return b.low ? `${line} Sta per finire: ricaricalo sulla piattaforma di DeepSeek.` : line;
}

/** A limit as typed ("5", "7,50"): dollars, null when the field is empty (no limit), undefined when it isn't one */
export function typedLimit(typed: string): number | null | undefined {
  const text = typed.trim().replace(/\s*\$$/, '').replace(',', '.');
  if (!text) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return undefined;
  return monthlyLimit(Number(text)) ?? undefined;
}

/** Said under a limit field that doesn't hold one */
export const LIMIT_HINT = `Scrivi i dollari, per esempio 5 o 7,50 (fino a ${MAX_MONTHLY_LIMIT}); vuoto: nessun massimo.`;

/** A limit as the field shows it: "7,5" → "7,50"; empty for none */
export const limitField = (monthly: number | null): string =>
  (monthly === null ? '' : monthly.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }));

/**
 * Said under one's own limit: what happens at it, and that it is Job Radar's own count, from the list prices. Anthropic
 * has a limit of its own in its console; DeepSeek is paid in advance, so its credit is the most it can spend
 */
export function limitNote(provider: CloudProvider): string {
  const sure = provider === 'anthropic'
    ? 'per esserne sicuro/a metti un limite anche nella console di Anthropic.'
    : 'DeepSeek si paga in anticipo, quindi non spende mai più del credito che ci metti.';
  return `Raggiunto il massimo, i nuovi annunci aspettano il 1° del mese. Job Radar fa il conto da sé, con i prezzi di listino: ${sure}`;
}
