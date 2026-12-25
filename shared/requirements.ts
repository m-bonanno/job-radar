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
  /** Colleagues and goods are called the same («in équipe con OSS», «documenti ADR»): only where it is asked (isAsked) */
  orNamed?: boolean;
}

export const REQUIREMENTS: readonly RequirementInfo[] = [
  { id: 'patente-b', group: 'patenti', label: 'Patente B', re: /automunit/i },
  { id: 'patente-c', group: 'patenti', label: 'Patente C', blocking: true },
  { id: 'patente-ce', group: 'patenti', label: 'Patente CE', blocking: true },
  { id: 'patente-d', group: 'patenti', label: 'Patente D', blocking: true },
  { id: 'cqc', group: 'patenti', label: 'CQC (carta di qualificazione del conducente)', blocking: true, re: /\bCQC\b|carta di qualificazione/i },
  { id: 'adr', group: 'patenti', label: 'ADR (merci pericolose)', blocking: true, re: /\bADR\b|merci pericolose/, orNamed: true },
  { id: 'haccp', group: 'attestati', label: 'Attestato HACCP', re: /haccp/i },
  { id: 'muletto', group: 'attestati', label: 'Patentino del muletto', re: /mulett|carrell[oi] elevator/i },
  { id: 'ple', group: 'attestati', label: 'Patentino PLE (piattaforme elevabili)', re: /\bPLE\b|piattaform[ae] (?:di lavoro )?(?:aere|elevabil)/ },
  {
    id: 'sicurezza', group: 'attestati', label: 'Corso sulla sicurezza sul lavoro',
    re: /(?:formazione|corso|attestato)\s+(?:\w+\s+){0,3}sicurezza|81\/0?8/i,
  },
  { id: 'primo-soccorso', group: 'attestati', label: 'Corso di primo soccorso', re: /primo soccorso|\bBLSD?\b/ },
  { id: 'antincendio', group: 'attestati', label: 'Corso antincendio', re: /antincendio/i },
  {
    id: 'oss', group: 'attestati', label: 'Qualifica OSS (operatore socio-sanitario)', blocking: true,
    re: /\bO\.?S\.?S\b|operat\w+(?:\/\w+)? socio[\s-]?sanitari/i, orNamed: true,
  },
  {
    id: 'asa', group: 'attestati', label: 'Qualifica ASA (ausiliario socio-assistenziale)', blocking: true,
    re: /\bA\.S\.A\b|\bASA\b|ausiliari\w*(?:\/\w+)? socio[\s-]?assistenzial/i, orNamed: true,
  },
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

/** A clause that only welcomes it: «gradita la patente C», «costituisce titolo preferenziale», «meglio se con patente C» */
const ONLY_WELCOME = /gradit|preferibil|preferenzial|di preferenza|apprezzat|\bplus\b|costituisce un vantaggio|meglio se|\bun valore aggiunto|valutat[oaie] positivamente/i;
/** A clause that says it isn't needed: «non è richiesta la patente», «sabato e domenica liberi» */
const NOT_NEEDED = new RegExp([
  String.raw`\bnon\b[^,;.]{0,20}(?:richiest|necessari|serv[eo]|obbligatori|indispensabil|previst)`,
  String.raw`\b(?:senza|niente)\s+(?:turn|week|fine settimana|notti|lavoro nottur|trasfert|patente)`,
  String.raw`(?:week[\s-]?end|fine settimana|sabat\w*|domenic\w*)\s+(?:sempre\s+)?liber`,
  String.raw`\bliber[oi]\s+(?:il\s+|la\s+)?(?:week|fine settimana|sabat|domenic)`,
  String.raw`\bmai\s+(?:di\s+|la\s+|il\s+)?(?:nott|domenic|sabat|week)`,
  String.raw`\bescluso\s+(?:il\s+|la\s+)?(?:sabato|domenica|week)`,
].join('|'), 'i');

/** How much experience is welcome or needed says nothing of the licence beside it: «patente C (meglio se con esperienza)» */
const EXPERIENCE = /(?:meglio se|preferibilmente|gradita)\s+(?:con\s+)?(?:\w+\s+)?esperienz\w*|esperienz[^,.;\n]{0,30}(?:\bnon\s|gradit|preferibil|apprezzat|valutat)[^,.;\n]*/gi;

/**
 * Where a clause ends: a full stop (not after an abbreviation or a single letter: «cat. D», «O.S.S.», «D.Lgs»; but yes
 * after a licence's: «patente C. Orario…»), a semicolon, a new line or a bullet, and a comma that starts a new phrase
 */
const CLAUSE = /[;\n•]+|(?<!\b(?:[A-Za-z]|cat|ecc|es|art|Lgs))\.(?!\d)|(?<=\b[BCDE])\.(?=\s)|,(?=\s*[a-zà-ú])/;

/** Words before it: who is looked for («cerchiamo OSS»), or whom and what the job deals with («coordinare gli OSS», «bolle ADR») */
const LOOKED_FOR = /cerc(?:a\b|h|a[nst])|selezion|candidat/i;
const DEALT_WITH = /\bin [ée]quipe|collabor|coordin|lavorer|affianc|support|conoscenz|gestion|document|bolle|normativ|stoccagg|\bcorsi\b|docen|tutor|consulen/i;
/** Words beside it that ask for it: «qualifica OSS», «ADR obbligatorio», «patente CE, CQC e ADR» */
const ASKED = /richie[ds]|necessari|obbligator|indispensabil|requisit|\bcorso\b|certific|abilita|qualific|attestat|diplom|\btitol[oi]\b|possess|munit|paten|\bCQC\b/i;
/** Does this clause ask for what it names at `at`? In the title, beside the words that ask, or as an item of a list («- ADR», «Figura: OSS») */
function isAsked(clause: string, at: number, title: boolean): boolean {
  const before = clause.slice(0, at);
  return !DEALT_WITH.test(before) && (title || LOOKED_FOR.test(before) || ASKED.test(clause) || /(?:^|:)[^\p{L}]*$/u.test(before));
}

/**
 * What a posting asks for, in the order of the list, each once: from its title and description. A clause that says it
 * isn't needed is skipped; one that only welcomes it makes it a plus (asked elsewhere as a must, it stays a must).
 * `cv`: the text is a CV, where a mention is enough
 */
export function requirementsOf(text: string | null | undefined, cv = false): Asked[] {
  if (!text) return [];
  const found = new Map<Requirement, boolean>();
  const add = (id: Requirement, plus: boolean) => found.set(id, (found.get(id) ?? true) && plus);
  const clauses = text.replace(EXPERIENCE, '').split(CLAUSE);
  // The first line is the title
  const title = text.split('\n', 1)[0]!.replace(EXPERIENCE, '').split(CLAUSE).length;
  for (const [i, clause] of clauses.entries()) {
    if (NOT_NEEDED.test(clause)) continue;
    const plus = ONLY_WELCOME.test(clause);
    for (const m of clause.matchAll(LICENCE)) {
      // «C/CE»: either will do, and CE covers C
      const letters = cv ? m[1]! : m[1]!.replace(/\bC1?\s*\/\s*C1?E\b/i, 'C');
      for (const letter of letters.toUpperCase().split(/[\s,/]+|\bE\b(?=\s)/)) {
        const id = LICENCE_LETTER[letter.replace(/1/g, '').trim()] ?? (letter.trim() === 'CQC' ? 'cqc' : undefined);
        if (id) add(id, plus);
      }
    }
    for (const r of REQUIREMENTS) {
      const at = r.re ? clause.search(r.re) : -1;
      if (at < 0 || (!cv && r.orNamed && !isAsked(clause, at, i < title))) continue;
      // «ASA/OSS»: either will do, and OSS covers ASA
      if (!cv && r.id === 'oss' && requirementInfo('asa').re!.test(clause)) continue;
      add(r.id, plus);
    }
  }
  return REQUIREMENT_IDS.filter((id) => found.has(id)).map((id) => ({ id, plus: found.get(id)! }));
}

/**
 * What the posting asks and what the profile has (#265): `has` undefined when the profile never said («Cosa hai» left
 * empty): nothing is then judged. What is higher up covers the lower one (CE covers C, C and D cover B, OSS covers ASA)
 */
export function haveIt(id: Requirement, has: readonly Requirement[]): boolean {
  if (has.includes(id)) return true;
  if (id === 'patente-c') return has.includes('patente-ce');
  if (id === 'patente-b') return has.some((h) => h === 'patente-c' || h === 'patente-ce' || h === 'patente-d');
  if (id === 'asa') return has.includes('oss');
  return false;
}

/** The first thing a posting can't do without that the profile lacks, for the score's cap and its red flag */
export function missingBlocking(text: string | null | undefined, has: readonly Requirement[] | undefined): Requirement | null {
  if (!has) return null;
  return requirementsOf(text).find((a) => !a.plus && requirementInfo(a.id).blocking && !haveIt(a.id, has))?.id ?? null;
}
