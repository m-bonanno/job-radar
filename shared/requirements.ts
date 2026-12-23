// What a posting asks the person to have (licences, certificates) or to be available for (shifts, weekends, nights,
// trips), and what the profile says it has (#265). Read from the posting's words with fixed rules, like the evidence
// the facts reader is checked against: no AI, the same answer every time, for every posting already stored.
// Shared by the server (the score's cap, judge.ts) and the web UI (the card, the open posting, Profilo → «Cosa hai»).

import type { Asked, Requirement } from './types.ts';

export type { Asked, Requirement };
export type RequirementGroup = 'patenti' | 'attestati' | 'disponibilita';

interface RequirementInfo {
  id: Requirement;
  group: RequirementGroup;
  /** In «Cosa hai» and in «Tutti i dati»: «Patente C», «Attestato HACCP», «Lavoro nel weekend» */
  label: string;
  /** Without it the job can't be done, and it takes more than a short course to get: the score is capped */
  blocking?: boolean;
  /** The words that ask for it (a driving licence's letters are read after «patente»: LICENCE_LETTER) */
  re?: RegExp;
}

export const REQUIREMENTS: readonly RequirementInfo[] = [
  { id: 'patente-b', group: 'patenti', label: 'Patente B', re: /automunit/i },
  { id: 'patente-c', group: 'patenti', label: 'Patente C', blocking: true },
  { id: 'patente-ce', group: 'patenti', label: 'Patente CE', blocking: true },
  { id: 'patente-d', group: 'patenti', label: 'Patente D', blocking: true },
  { id: 'cqc', group: 'patenti', label: 'CQC (carta di qualificazione del conducente)', blocking: true, re: /\bCQC\b|carta di qualificazione/i },
  { id: 'adr', group: 'patenti', label: 'ADR (merci pericolose)', blocking: true, re: /\bADR\b|merci pericolose/ },
  { id: 'haccp', group: 'attestati', label: 'Attestato HACCP', re: /haccp/i },
  { id: 'muletto', group: 'attestati', label: 'Patentino del muletto', re: /mulett|carrell[oi] elevator/i },
  { id: 'ple', group: 'attestati', label: 'Patentino PLE (piattaforme elevabili)', re: /\bPLE\b|piattaform[ae] (?:di lavoro )?(?:aere|elevabil)/ },
  {
    id: 'sicurezza', group: 'attestati', label: 'Corso sulla sicurezza sul lavoro',
    re: /(?:formazione|corso|attestato)\s+(?:\w+\s+){0,3}sicurezza|81\/0?8/i,
  },
  { id: 'primo-soccorso', group: 'attestati', label: 'Corso di primo soccorso', re: /primo soccorso|\bBLSD?\b/ },
  { id: 'antincendio', group: 'attestati', label: 'Corso antincendio', re: /antincendio/i },
  { id: 'oss', group: 'attestati', label: 'Qualifica OSS (operatore socio-sanitario)', blocking: true, re: /\bO\.?S\.?S\b|operatore socio[\s-]?sanitari/ },
  { id: 'asa', group: 'attestati', label: 'Qualifica ASA (ausiliario socio-assistenziale)', blocking: true, re: /\bA\.S\.A\b|\bASA\b|ausiliari[oa] socio[\s-]?assistenzial/ },
  { id: 'turni', group: 'disponibilita', label: 'Turni', re: /\bturn[io]\b|turnazion|a rotazione|ciclo continuo/i },
  {
    id: 'weekend', group: 'disponibilita', label: 'Lavoro nel weekend',
    re: /week[\s-]?end|fine settimana|\bsabat[oi]\b|\bdomenic[ah]e?\b|festiv/i,
  },
  { id: 'notte', group: 'disponibilita', label: 'Lavoro di notte', re: /nottur|di notte|\bnotti\b/i },
  { id: 'trasferte', group: 'disponibilita', label: 'Trasferte', re: /trasfert/i },
];

export const REQUIREMENT_IDS: readonly Requirement[] = REQUIREMENTS.map((r) => r.id);
/**
 * Said once, in «Cosa cerchi» → «Turni e weekend» (`shiftsOk`), not ticked again in «Cosa hai»: ticked there, the
 * profile has them; not ticked is «not said» (it discards nothing), so they are never missing
 */
export const FROM_SHIFTS: readonly Requirement[] = ['turni', 'weekend'];
/** What «Cosa hai» has a box for */
export const TICKABLE: readonly RequirementInfo[] = REQUIREMENTS.filter((r) => !FROM_SHIFTS.includes(r.id));
export const REQUIREMENT_GROUP_LABEL: Record<RequirementGroup, string> = {
  patenti: 'Patenti', attestati: 'Attestati e qualifiche', disponibilita: 'Disponibile per',
};
export const requirementInfo = (id: Requirement): RequirementInfo => REQUIREMENTS.find((r) => r.id === id)!;

/** A driving licence's letters after «patente»: «patente B», «patenti C e CE», «patente di guida cat. D» */
const LICENCE_LETTER: Record<string, Requirement> = { B: 'patente-b', C: 'patente-c', CE: 'patente-ce', D: 'patente-d' };
const LICENCE = /patent[ei]\b(?:\s+(?:di guida|tipo|cat\.?|categori[ae]))*((?:[\s,/]+(?:e\s+)?(?:B|C1?|C1?E|D1?|D1?E|CQC)\b)+)/gi;

/** A clause that only welcomes it: «gradita la patente C», «costituisce titolo preferenziale» */
const ONLY_WELCOME = /gradit|preferibil|preferenzial|apprezzat|\bplus\b|costituisce un vantaggio/i;
/** A clause that says it isn't needed: «non è richiesta la patente», «sabato e domenica liberi» */
const NOT_NEEDED = new RegExp([
  String.raw`\bnon\b[^,;.]{0,20}(?:richiest|necessari|serv[eo]|obbligatori|previst)`,
  String.raw`\b(?:senza|niente)\s+(?:turn|week|fine settimana|notti|lavoro nottur|trasfert|patente)`,
  String.raw`(?:week[\s-]?end|fine settimana|sabat\w*|domenic\w*)\s+(?:sempre\s+)?liber`,
  String.raw`\bliber[oi]\s+(?:il\s+|la\s+)?(?:week|fine settimana|sabat|domenic)`,
  String.raw`\bmai\s+(?:di\s+|la\s+|il\s+)?(?:nott|domenic|sabat|week)`,
  String.raw`\bescluso\s+(?:il\s+|la\s+)?(?:sabato|domenica|week)`,
].join('|'), 'i');

/**
 * Where a clause ends: a full stop (not after an abbreviation or a single letter: «cat. D», «O.S.S.», «D.Lgs»), a
 * semicolon, a new line or a bullet, and a comma that starts a new phrase
 */
const CLAUSE = /[;\n•]+|(?<!\b(?:[A-Za-z]|cat|ecc|es|art|Lgs))\.(?!\d)|,(?=\s*[a-zà-ú])/;


/**
 * What a posting asks for, in the order of the list, each once: from its title and description. A clause that says it
 * isn't needed is skipped; one that only welcomes it makes it a plus (asked elsewhere as a must, it stays a must)
 */
export function requirementsOf(text: string | null | undefined): Asked[] {
  if (!text) return [];
  const found = new Map<Requirement, boolean>();
  const add = (id: Requirement, plus: boolean) => found.set(id, (found.get(id) ?? true) && plus);
  for (const clause of text.split(CLAUSE)) {
    if (NOT_NEEDED.test(clause)) continue;
    const plus = ONLY_WELCOME.test(clause);
    for (const m of clause.matchAll(LICENCE)) {
      for (const letter of m[1]!.toUpperCase().split(/[\s,/]+|\bE\b(?=\s)/)) {
        const id = LICENCE_LETTER[letter.replace(/1/g, '').trim()] ?? (letter.trim() === 'CQC' ? 'cqc' : undefined);
        if (id) add(id, plus);
      }
    }
    for (const r of REQUIREMENTS) if (r.re?.test(clause)) add(r.id, plus);
  }
  return REQUIREMENT_IDS.filter((id) => found.has(id)).map((id) => ({ id, plus: found.get(id)! }));
}

/**
 * What the posting asks and what the profile has (#265): `has` undefined when the profile never said («Cosa hai» left
 * empty): nothing is then judged. A licence higher up covers the lower one (CE covers C, C and D cover B)
 */
export function haveIt(id: Requirement, has: readonly Requirement[]): boolean {
  if (has.includes(id)) return true;
  if (id === 'patente-c') return has.includes('patente-ce');
  if (id === 'patente-b') return has.some((h) => h === 'patente-c' || h === 'patente-ce' || h === 'patente-d');
  return false;
}

/** The first thing a posting can't do without that the profile lacks, for the score's cap and its red flag */
export function missingBlocking(text: string | null | undefined, has: readonly Requirement[] | undefined): Requirement | null {
  if (!has) return null;
  return requirementsOf(text).find((a) => !a.plus && requirementInfo(a.id).blocking && !haveIt(a.id, has))?.id ?? null;
}
