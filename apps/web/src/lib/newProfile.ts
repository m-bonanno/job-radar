// The new profile's form: «Crea il profilo» is never greyed out (#248). A job typed and not added yet is added when
// the form is sent, and what is still missing is said under the button, with the focus moved to its field. Plain
// functions, tested in apps/web/test.

/**
 * The jobs to search, with what is still typed in their field and not added (Invio or «Aggiungi» forgotten): commas
 * part several, as in the field; repeats, words too long and words past the limit are left out
 */
export function withTyped(queries: readonly string[], typed: string, limit: { items: number; length: number }): string[] {
  const next = [...queries];
  for (const word of typed.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (next.some((q) => q.toLowerCase() === word.toLowerCase())) continue;
    if (word.length > limit.length || next.length >= limit.items) continue;
    next.push(word);
  }
  return next;
}

export interface Missing {
  field: 'name' | 'town' | 'queries';
  text: string;
}

/** The first thing still missing, in the form's order, or null when the profile can be made */
export function newProfileMissing(p: { name: string; town: string; queries: readonly string[] }): Missing | null {
  if (!p.name.trim()) return { field: 'name', text: 'Manca il nome di chi cerca lavoro: scrivilo nel primo campo.' };
  if (!p.town.trim()) return { field: 'town', text: 'Manca la città o il paese dove cercare lavoro.' };
  if (!p.queries.length) {
    return { field: 'queries', text: 'Manca il lavoro da cercare: scrivilo e premi Invio, o tocca un suggerimento.' };
  }
  return null;
}
