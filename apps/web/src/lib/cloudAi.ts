import { ANTHROPIC_KEY, cloudModel, CLOUD_MODELS, monthlyEstimate, POSTINGS_PER_DAY, type CloudUsage } from '../../../../shared/cloudAi.ts';

// «Quale AI usa» in Profilo and «AI su internet» in Stato: the words and numbers, kept out of the components.

/** Dollars as Italians write them: "0,54 $"; under a cent "meno di 0,01 $" */
export function dollars(n: number): string {
  if (n > 0 && n < 0.005) return 'meno di 0,01 $';
  return `${n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

/** The model's name, or its id when it is no longer in the list */
export const modelName = (id: string): string => cloudModel(id)?.label ?? id;

/** The models to choose from, each with what a month of scoring costs */
export const modelOptions = () => CLOUD_MODELS.map((m) => ({
  id: m.id,
  label: `${m.label}: circa ${dollars(monthlyEstimate(m.id))} al mese`,
}));

/** Said under the model list: what the estimate counts */
export const ESTIMATE_NOTE = `Stima per ${POSTINGS_PER_DAY} annunci valutati al giorno; dettagli, voti e lettere costano un po' in più. `
  + 'Il conto vero lo vedi qui sotto e in Stato.';

/** A key as typed: null when it looks right (Anthropic checks it before it is saved) */
export function keyError(typed: string): string | null {
  const key = typed.trim();
  if (!key) return 'Incolla la chiave della tua API Anthropic';
  if (!ANTHROPIC_KEY.test(key)) return 'Non sembra una chiave Anthropic: inizia con «sk-ant-»';
  return null;
}

/** "Questo mese 120 richieste, circa 1,23 $ (in tutto 300 richieste, 3,10 $)" */
export function usageLine(month: CloudUsage, total: CloudUsage): string {
  if (total.calls === 0) return 'Ancora nessuna richiesta.';
  const part = (u: CloudUsage) => `${u.calls} ${u.calls === 1 ? 'richiesta' : 'richieste'}, circa ${dollars(u.cost)}`;
  return month.calls === total.calls ? `Finora ${part(total)}.` : `Questo mese ${part(month)} (in tutto ${part(total)}).`;
}

/** Said in Persone when a profile changed hands: its key of the AI on the internet doesn't pass with it */
export const ownerSaved = (profile: string, aiKeyDeleted: boolean): string => (aiKeyDeleted
  ? `Salvato. Il profilo ${profile} usava l'AI su internet con la chiave della persona di prima: la chiave è cancellata, `
    + "e ora valuta l'AI di questo computer."
  : 'Salvato.');
