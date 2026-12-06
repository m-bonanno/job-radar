import {
  cloudModel, modelsOf, monthlyEstimate, POSTINGS_PER_DAY, PROVIDER, type CloudKeyFrom, type CloudProvider, type CloudUsage,
} from '../../../../shared/cloudAi.ts';

// «Quale AI usa» in Profilo, «AI su internet» in Stato and in Impostazioni: the words and numbers, kept out of the
// components.

/** Dollars as Italians write them: "0,54 $"; under a cent "meno di 0,01 $" */
export function dollars(n: number): string {
  if (n > 0 && n < 0.005) return 'meno di 0,01 $';
  return `${n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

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
  return `Stima per ${POSTINGS_PER_DAY} annunci valutati al giorno; dettagli, voti e lettere costano un po' in più.${hours} `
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
export function householdRemoveText(using: readonly string[], provider: CloudProvider): string {
  const ask = `Rimuovere la chiave di casa per ${PROVIDER[provider].ai}? Viene cancellata da questo computer`;
  if (using.length === 0) return `${ask}.`;
  const who = using.length === 1 ? `il profilo ${using[0]} torna` : `i profili ${namesText(using)} tornano`;
  return `${ask}, e ${who} all'AI di questo computer.`;
}

/** Said in Impostazioni when a profile may use the household's keys (one or two), or no longer */
export function grantSaved(profile: string, granted: boolean, wasUsing: boolean, keys = 1): string {
  const them = keys > 1 ? 'le chiavi di casa' : 'la chiave di casa';
  if (granted) return `Il profilo ${profile} ora può scegliere ${them}, in Profilo → AI e voti → «Quale AI usa».`;
  return wasUsing
    ? `Il profilo ${profile} non può più usare ${them}: ora valuta l'AI di questo computer.`
    : `Il profilo ${profile} non può più usare ${them}.`;
}
