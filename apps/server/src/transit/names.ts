// Stop names as printed in the timetable ("V. S. SISTO", "P.PARTIGIANI (PG)", "BV.STAZ.P.ELCINO")
// compared with the names of bus stops on OpenStreetMap ("Viale San Sisto", "Perugia, Busterminal
// Piazza Partigiani"). Abbreviations are matched by prefix or by a short list of expansions;
// whole words must appear on both sides.

export interface NameToken {
  text: string;
  /** Abbreviated in the timetable ("V.", "S.", "STAZ.") */
  abbr: boolean;
}

const STOPWORDS = new Set(['di', 'del', 'della', 'dei', 'delle', 'dell', 'degli', 'd', 'l', 'la', 'le', 'lo', 'il', 'e', 'in', 'pg', 'perugia']);

/** Abbreviations whose expansion doesn't start with the same letters */
const EXPANSIONS: Record<string, string[]> = {
  bv: ['bivio'],
  mm: ['minimetro', 'minimetrò', 'mm'],
  f: ['ferro'],
  cntr: ['centro'],
};

/** Words that the timetable adds but OSM names usually leave out */
export const OPTIONAL = new Set(['cva', 'mm', 'cap', 'capolinea', 'perugia', 'pg']);

/** Common words that don't identify a place on their own ("Cimitero" is in many stop names) */
const GENERIC = new Set(['cimitero', 'cimit', 'chiesa', 'ch', 'scuole', 'scuola', 'stazione', 'staz', 'capolinea', 'bivio',
  'rotatoria', 'via', 'viale', 'strada', 'str', 'piazza', 'piazzale', 'ponte', 'porta', 'centro', 'commerciale', 'com',
  'san', 'santa', 'sant', 'santo', 'madonna', 'monte', 'casa', 'case', 'villa', 'villaggio', 'alta', 'bassa', 'nuovo', 'nuova']);

// The timetable writes apostrophes as backticks ("D`ODDI"), which count as a diacritic: replaced first
const fold = (s: string) => s.replace(/[`’]/g, "'").normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export function tokens(name: string): NameToken[] {
  const s = fold(name).replace(/\(pg\)/g, ' ').replace(/[`'’_]/g, ' ');
  const out: NameToken[] = [];
  for (const m of s.matchAll(/([a-z0-9]+)(\.?)/g)) {
    const text = m[1]!;
    const abbr = m[2] === '.' || (text.length === 1 && !/\d/.test(text));
    if (!abbr && STOPWORDS.has(text)) continue;
    out.push({ text, abbr });
  }
  return out;
}

function editDistanceAtMost1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * What a one-letter abbreviation can stand for. Without this, "V." would match any word starting
 * with v ("P. VALLECEPPI" would match "V. Palermo"). Other letters (first-name initials) match by prefix.
 */
const LETTERS: Record<string, string[]> = {
  v: ['via', 'viale', 'vicolo', 'v'],
  p: ['piazza', 'piazzale', 'ponte', 'porta', 'pieve', 'parco', 'pian', 'p'],
  s: ['san', 'santa', 'sant', 'santo', 's'],
  c: ['corso', 'casa', 'case', 'castel', 'colle', 'centro', 'c'],
  m: ['maria', 'monte', 'madonna', 'm'],
  d: ['don', 'della', 'del', 'di', 'dell', 'd'],
};

/** Does abbreviation `a` (from either name) stand for word `w`? */
function abbrFits(a: string, w: string): boolean {
  if (a.length === 1) return LETTERS[a] ? LETTERS[a].includes(w) : w.startsWith(a);
  return w.startsWith(a) || (EXPANSIONS[a] ?? []).includes(w);
}

/** Does timetable token `t` stand for OSM token `o`? */
function tokenMatch(t: NameToken, o: NameToken): boolean {
  if (t.abbr && o.abbr) return t.text === o.text || abbrFits(t.text, o.text) || abbrFits(o.text, t.text);
  if (t.abbr) return abbrFits(t.text, o.text);
  // An OSM initial ("V.G. Dottori") is a first name: it never stands for a timetable word
  if (o.abbr) return (o.text.length > 1 || o.text in LETTERS) && abbrFits(o.text, t.text);
  if (t.text === o.text || (EXPANSIONS[t.text] ?? []).includes(o.text)) return true;
  return t.text.length >= 6 && editDistanceAtMost1(t.text, o.text);
}

export interface NameMatch {
  /** Every needed timetable word was found */
  full: boolean;
  /** Higher is better: matched timetable words, minus OSM words left over */
  score: number;
  /** Whole (not abbreviated) timetable words found */
  wholeMatched: number;
  /** Of those, the distinctive ones (not "cimitero", "via", "san"...) */
  distinctive: number;
}

/**
 * Compare a timetable name with an OSM name. Each timetable token takes the first unused OSM token
 * it matches, in order (abbreviations then words, as printed).
 */
export function compareNames(timetable: string, osm: string): NameMatch {
  const t = tokens(timetable);
  const o = tokens(osm);
  const used = new Set<number>();
  let score = 0;
  let wholeMatched = 0;
  let distinctive = 0;
  let full = t.length > 0;
  t.forEach((tok, i) => {
    const k = o.findIndex((x, idx) => !used.has(idx) && tokenMatch(tok, x));
    if (k >= 0) {
      used.add(k);
      score += tok.abbr ? 0.5 : 1;
      if (!tok.abbr && !OPTIONAL.has(tok.text)) wholeMatched++;
      if (!tok.abbr && !OPTIONAL.has(tok.text) && !GENERIC.has(tok.text)) distinctive++;
    } else if (OPTIONAL.has(tok.text)) {
      // fine: often left out
    } else if (tok.abbr && tok.text.length === 1 && i > 0 && /^(v|p|s|str|bv|c)$/.test(t[0]!.text)) {
      // A first-name initial after the street type ("V.B.TECCHI" = "Via Tecchi"): OSM often leaves it out
      score -= 0.25;
    } else {
      full = false;
    }
  });
  const leftover = o.filter((x, idx) => !used.has(idx) && !OPTIONAL.has(x.text)).length;
  return { full, score: score - 0.25 * leftover, wholeMatched, distinctive };
}

/** Abbreviation choices for searching a stop by name ("P." is a square, a bridge, a gate...) */
const SEARCH_EXPANSIONS: Record<string, string[]> = {
  v: ['Via', 'Viale'],
  p: ['Piazza', 'Ponte', 'Porta', 'Piazzale', 'Pieve'],
  s: ['San', 'Santa', "Sant'"],
  str: ['Strada'],
  bv: ['Bivio'],
  c: ['Corso', 'Colle', 'Casa', 'Castel'],
  m: ['Maria', 'Monte', 'Madonna'],
  staz: ['Stazione'],
  osp: ['Ospedale'],
  ist: ['Istituto'],
  cimit: ['Cimitero'],
  ch: ['Chiesa'],
  cap: ['Capolinea'],
  d: ['Don', 'Della', 'Di'],
  f: ['Ferro'],
  g: [''],
  l: [''],
  a: [''],
  r: [''],
  b: [''],
  y: [''],
  z: [''],
};

/**
 * Spelled-out versions of a timetable name for a geocoder search: "V. DELL`ACERO" -> "Via dell'Acero",
 * "P. FELCINO" -> "Piazza Felcino", "Ponte Felcino"... (at most `max` variants). Initials of first
 * names are dropped ("V.A.VECCHI" -> "Via Vecchi").
 */
export function searchVariants(name: string, max = 6): string[] {
  const words = fold(name)
    .replace(/\(pg\)/g, ' ')
    // "C. COM.", "C.COM", "CNTR COM.LE": a shopping centre
    .replace(/\bc\.\s*com\b\.?|\bcntr\s+com\.?le\b|\bcom\.le\b/g, ' centro commerciale ')
    .replace(/`/g, "'")
    .replace(/_/g, ' ')
    .match(/[a-z0-9]+(?:'|\.)?/g) ?? [];
  let variants: string[] = [''];
  for (const w of words) {
    const abbr = w.endsWith('.');
    const base = w.replace(/\.$/, '');
    if (OPTIONAL.has(base)) continue;
    let options: string[];
    if (abbr || base.length === 1) options = SEARCH_EXPANSIONS[base] ?? [base];
    else options = [base.charAt(0).toUpperCase() + base.slice(1)];
    const next: string[] = [];
    for (const v of variants) {
      for (const o of options) next.push(!o ? v : v.endsWith("'") ? `${v}${o}` : `${v} ${o}`);
    }
    variants = next.slice(0, max * 4);
  }
  return [...new Set(variants.map((v) => v.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, max);
}
