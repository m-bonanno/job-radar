/** "ora", "12 min fa", "3 h fa", "ieri", "5 giorni fa" */
export function timeAgo(iso: string | null): string {
  if (!iso) return '';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return 'ora';
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h fa`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ieri' : `${d} giorni fa`;
}

/** "1 annuncio" / "3 annunci" */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Short Italian words that are not acronyms
const SMALL_WORDS = new Set([
  'a', 'ad', 'al', 'ai', 'con', 'da', 'dal', 'dei', 'del', 'di', 'e', 'ed', 'fra', 'gli', 'i', 'il', 'in', 'la',
  'le', 'lo', 'nei', 'nel', 'o', 'per', 'su', 'sul', 'tra', 'un', 'una', 'uno', 'f', 'm', 'h',
]);

/**
 * Titles some sources send in ALL CAPS, in sentence case. Words of 2-3 letters that are
 * not common Italian words are kept as acronyms ("HR", "CAD", "ERP").
 */
export function displayTitle(title: string): string {
  const letters = title.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return title;
  const text = title.replace(/\p{L}+/gu, (w) =>
    w.length >= 2 && w.length <= 3 && !SMALL_WORDS.has(w.toLowerCase()) ? w : w.toLowerCase());
  return text.replace(/\p{L}/u, (c) => c.toUpperCase());
}
