// Text helpers with no side effects (safe to import from tests)

/** Lowercase, strip accents and punctuation: used for dedup keys and keyword matching */
export function normalize(text: string | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
