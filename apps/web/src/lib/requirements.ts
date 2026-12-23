// «Cosa hai» against what a posting asks (#265): the rows of «Requisiti» in «Tutti i dati» and the card's one warning.
// What a posting asks is read on the server with fixed rules (shared/requirements.ts, Match.asked). No DOM here.

import type { Profile } from '../../../../shared/types.ts';
import { FROM_SHIFTS, haveIt, requirementInfo, type Asked, type Requirement } from '../../../../shared/requirements.ts';

/** «Cosa hai» after ticking or unticking one: nothing ticked is «not said» (undefined), not «has nothing» */
export function hasAfter(has: readonly Requirement[] | undefined, id: Requirement, on: boolean): Requirement[] | undefined {
  const next = on ? [...new Set([...(has ?? []), id])] : (has ?? []).filter((h) => h !== id);
  return next.length ? next : undefined;
}

export type HaveState = 'have' | 'missing' | 'unknown';

export interface RequirementRow {
  id: Requirement;
  label: string;
  state: HaveState;
  /** Only welcome («gradita»), not a must */
  plus: boolean;
  /** «Patente C: non ce l'hai (è un di più)» */
  text: string;
  /** On the card, without the explanation in brackets: «CQC: non ce l'hai» */
  short: string;
  /** The card tag's tooltip */
  tip: string;
}

const availability = (id: Requirement) => requirementInfo(id).group === 'disponibilita';

function stateText(id: Requirement, state: HaveState): string {
  if (state === 'have') return availability(id) ? 'ti va bene' : "ce l'hai";
  if (state === 'missing') return availability(id) ? "non l'hai spuntato" : "non ce l'hai";
  return '';
}

/** What the rows need of the profile: «Cosa hai», and «Turni e weekend» of «Cosa cerchi» */
export type HasProfile = Pick<Profile, 'has' | 'shiftsOk'>;

function stateOf(id: Requirement, p: HasProfile): HaveState {
  // Shifts and weekends are said in «Cosa cerchi»: not ticked there is «not said», never «missing»
  if (FROM_SHIFTS.includes(id)) return p.shiftsOk ? 'have' : 'unknown';
  return !p.has ? 'unknown' : haveIt(id, p.has) ? 'have' : 'missing';
}

/**
 * Each thing the posting asks, and whether the profile has it: «unknown» when «Cosa hai» was never filled in (then
 * the rows only say what is asked)
 */
export function requirementRows(asked: readonly Asked[] | undefined, p: HasProfile): RequirementRow[] {
  return (asked ?? []).map(({ id, plus }) => {
    const label = requirementInfo(id).label;
    const state = stateOf(id, p);
    const said = stateText(id, state);
    const short = `${label.replace(/ \(.*\)$/, '')}${said ? `: ${said}` : ''}`;
    const tip = `L'annuncio chiede: ${label}${plus ? ' (è un di più)' : ''}. In Profilo → «Cosa hai» ${
      state === 'have' ? 'è spuntato' : 'non è spuntato'}.`;
    return { id, label, state, plus, text: `${label}${said ? `: ${said}` : ''}${plus ? ' (è un di più)' : ''}`, short, tip };
  });
}

/**
 * The card's warning: the first must (not only welcome) the profile lacks, the hard ones first (the score is capped
 * for them: judge.ts). None when «Cosa hai» was never filled in
 */
export function missingOnCard(asked: readonly Asked[] | undefined, p: HasProfile): RequirementRow | null {
  const missing = requirementRows(asked, p).filter((r) => r.state === 'missing' && !r.plus);
  return missing.find((r) => requirementInfo(r.id).blocking) ?? missing.find((r) => !availability(r.id)) ?? missing[0] ?? null;
}
