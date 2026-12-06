// Curated Italian suggestions for the profile forms: what to search on job boards, and words that
// usually mark postings to avoid. Shared so the server could use them too; nothing here is personal.

export interface SearchGroup {
  /** Area of work, shown as a heading */
  area: string;
  /** Words as people type them on job boards: masculine and feminine forms are separate searches */
  words: string[];
}

export const SEARCH_GROUPS: SearchGroup[] = [
  {
    area: 'Ufficio e segreteria',
    words: [
      'segretaria', 'segretario', 'addetta segreteria', 'addetto segreteria', 'impiegata amministrativa',
      'impiegato amministrativo', 'impiegata contabile', 'impiegato contabile', 'receptionist', 'front office', 'back office',
      'addetta accoglienza', 'addetto accoglienza', 'centralinista', 'inserimento dati', 'data entry',
      'segreteria studio medico', 'assistente alla poltrona',
    ],
  },
  {
    area: 'Assistenza clienti',
    words: ['customer care', 'customer service', 'operatrice call center inbound', 'operatore call center inbound'],
  },
  {
    area: 'Vendita',
    words: [
      'commessa', 'commesso', 'addetta vendite', 'addetto vendite', 'sales assistant', 'cassiera', 'cassiere',
      'addetta cassa', 'addetto cassa', 'banconista', 'scaffalista', 'addetta reparto', 'addetto reparto',
    ],
  },
  {
    area: 'Ristorazione e hotel',
    words: [
      'cameriera', 'cameriere', 'barista', 'aiuto cuoca', 'aiuto cuoco', 'lavapiatti', 'addetta sala', 'addetto sala',
      'addetta mensa', 'addetto mensa', 'receptionist hotel', 'cameriera ai piani', 'cameriere ai piani',
    ],
  },
  {
    area: 'Logistica e produzione',
    words: [
      'magazziniera', 'magazziniere', 'addetta magazzino', 'addetto magazzino', 'addetta confezionamento',
      'addetto confezionamento', 'operaia', 'operaio', 'addetta produzione', 'addetto produzione', 'carrellista',
    ],
  },
  {
    area: 'Informatica',
    words: [
      'sviluppatore', 'developer', 'software developer', 'software engineer', 'backend developer', 'frontend developer',
      'full stack developer', 'web developer', 'devops engineer', 'data analyst', 'data engineer', 'sistemista',
      'tecnico informatico', 'help desk', 'qa tester',
    ],
  },
  { area: 'Pulizie', words: ['addetta pulizie', 'addetto pulizie', 'pulizie uffici', 'colf', 'governante'] },
  {
    area: 'Assistenza alla persona',
    words: [
      'OSS', 'operatrice socio sanitaria', 'operatore socio sanitario', 'badante', 'assistente familiare', 'babysitter',
      'educatrice', 'educatore',
    ],
  },
];

export interface ExcludePreset {
  /** The word stored in the profile ("*" at the end: any ending) */
  word: string;
  /** Plain-Italian explanation shown next to it */
  why: string;
  /** A broader preset that already discards what this one does («solo provvigioni» within «provvigion*») */
  within?: string;
}

/** The presets in groups, so fifteen words read as four short lists (Profilo → «Parole da escludere») */
export interface ExcludeGroup {
  title: string;
  presets: ExcludePreset[];
}

/**
 * Words that usually mark postings to avoid. Deliberately absent: "p.iva" (matches the company's own
 * VAT number at the bottom of many real postings) and "stag*" (would also drop "stagionale").
 */
export const EXCLUDE_GROUPS: ExcludeGroup[] = [
  {
    title: 'Vendita e provvigioni',
    presets: [
      { word: 'porta a porta', why: 'Vendita andando di casa in casa.' },
      { word: 'provvigion*', why: 'Paga legata a quanto vendi. Scarta anche «fisso + provvigioni».' },
      { word: 'solo provvigioni', why: 'Solo provvigioni, senza fisso: più mirato di «provvigion…».', within: 'provvigion*' },
      { word: 'agente di commercio', why: 'Lavoro da agente, pagato a provvigione.' },
      { word: 'enasarco', why: 'La cassa degli agenti di commercio: indica un lavoro da agente.' },
      { word: 'vendita telefonica', why: 'Telefonare a sconosciuti per vendere.' },
      { word: 'outbound', why: 'Chiamate in uscita per vendere (call center).' },
      { word: 'network marketing', why: 'Guadagni vendendo e reclutando altri venditori.' },
    ],
  },
  {
    title: 'Soldi a carico tuo',
    presets: [
      { word: 'partita iva', why: 'Ti fanno aprire la partita IVA: niente stipendio, tasse e contributi a carico tuo. Scarta anche «non serve partita IVA».' },
      { word: 'investimento iniziale', why: 'Ti chiedono soldi per cominciare.' },
    ],
  },
  {
    title: 'Contratti e requisiti',
    presets: [
      { word: 'tirocin*', why: 'Tirocinio: un rimborso spese al posto dello stipendio.' },
      { word: 'garanzia giovani', why: 'Riservati a chi ha meno di 30 anni.' },
      { word: 'automunit*', why: 'Serve un\'auto tua (utile se ti muovi con i mezzi pubblici).' },
    ],
  },
  {
    title: 'Orari e altro',
    presets: [
      { word: 'notturn*', why: 'Lavoro di notte. Scarta anche «niente turni notturni».' },
      { word: 'volantinaggio', why: 'Distribuire volantini, spesso pagato a pezzo.' },
    ],
  },
];

/** Every preset, in the groups' order */
export const EXCLUDE_PRESETS: ExcludePreset[] = EXCLUDE_GROUPS.flatMap((g) => g.presets);

/** A suggestion as a chip: one word, or the two forms of a job name under one neutral label («cassiere/a») */
export interface SuggestionChip {
  label: string;
  /** What a tap adds: both forms, as job boards search them apart */
  words: string[];
}

/** One word of two forms: «cassiere/a» from cassiera and cassiere, «operatore/trice»; null when not the same word */
function neutralWord(x: string, y: string): string | null {
  if (x === y) return x;
  for (const [f, m] of [[x, y], [y, x]] as const) {
    if (f.endsWith('trice') && m.endsWith('tore') && f.slice(0, -5) === m.slice(0, -4)) return `${m}/trice`;
    if (f.endsWith('a') && /[oe]$/.test(m) && f.slice(0, -1) === m.slice(0, -1)) return `${m}/a`;
  }
  return null;
}

/** «impiegato/a amministrativo/a» for impiegata amministrativa and impiegato amministrativo; null when not a pair */
export function neutralForm(a: string, b: string): string | null {
  const [ta, tb] = [a.split(' '), b.split(' ')];
  if (a === b || ta.length !== tb.length) return null;
  const words = ta.map((x, i) => neutralWord(x, tb[i]!));
  return words.every((w) => w !== null) ? words.join(' ') : null;
}

/**
 * Suggestions as chips: the feminine and masculine forms of a job name become one neutral chip that adds both
 * (#159), like the «/a» names elsewhere in the page; any other word stays a chip of its own, in the same order
 */
export function pairForms(words: string[]): SuggestionChip[] {
  const used = new Set<number>();
  const chips: SuggestionChip[] = [];
  words.forEach((w, i) => {
    if (used.has(i)) return;
    const j = words.findIndex((other, k) => k > i && !used.has(k) && neutralForm(w, other) !== null);
    if (j < 0) return chips.push({ label: w, words: [w] });
    used.add(j);
    chips.push({ label: neutralForm(w, words[j]!)!, words: [w, words[j]!] });
  });
  return chips;
}

/** Words too generic to say two job names are related ("addetta vendite" vs "addetta pulizie") */
const GENERIC = new Set(['addetta', 'addetto', 'operatrice', 'operatore', 'impiegata', 'impiegato', 'assistente',
  'responsabile', 'per', 'con', 'della', 'del', 'dei', 'alla', 'junior', 'senior']);
const tokens = (s: string) => s.toLowerCase().split(/[^a-zà-ù0-9]+/).filter((t) => t.length > 2 && !GENERIC.has(t));

/**
 * The curated groups related to what a list already has: each scored by the words it shares with it
 * ("backend developer" -> Informatica). A list still empty gets the two most common areas.
 */
export function relatedGroups(queries: string[]): { group: SearchGroup; related: boolean }[] {
  const mine = new Set(queries.flatMap(tokens));
  if (!mine.size) return SEARCH_GROUPS.map((group, i) => ({ group, related: i < 2 }));
  const score = (g: SearchGroup) => g.words.flatMap(tokens).filter((t) => mine.has(t)).length;
  return SEARCH_GROUPS
    .map((group) => ({ group, related: score(group) > 0, s: score(group) }))
    .sort((a, b) => b.s - a.s)
    .map(({ group, related }) => ({ group, related }));
}

/**
 * Search words from the postings already found: short titles that recur among the well-scored jobs
 * of a track, lower-cased, without "(m/f)" and the like. Computed in the browser from loaded data.
 */
export function titleSuggestions(titles: string[], limit = 10): string[] {
  const count = new Map<string, number>();
  for (const raw of titles) {
    const t = raw.toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, ' ')
      .replace(/\b(m\/f|f\/m|m\/w|h\/f|full[- ]time|part[- ]time|junior|senior|jr|sr)\b/g, ' ')
      .split(/\s[-–|:]\s|[,;]/)[0]!
      .replace(/\s+/g, ' ').trim();
    const words = t.split(' ');
    if (words.length < 1 || words.length > 4 || t.length < 4) continue;
    count.set(t, (count.get(t) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, limit);
}
