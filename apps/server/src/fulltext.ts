import { isExcerptText } from '../../../shared/rules.ts';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The posting's full text from its own page, when the source gave only an excerpt: from where the
 * excerpt's first words appear in the page (so it is this posting, not a list or a login page), when
 * that is clearly longer than the excerpt. Null otherwise.
 */
export function fullTextFrom(source: string, excerpt: string | null, page: string): string | null {
  const start = (excerpt ?? '').replace(/…\s*$/, '').trim();
  if (!page || !isExcerptText(source, start.length)) return null;
  const words = start.split(/\s+/).filter(Boolean).slice(0, 8);
  if (words.length < 5) return null;
  const at = new RegExp(words.map(escapeRegex).join('\\s+'), 'i').exec(page);
  if (!at) return null;
  const text = page.slice(at.index, at.index + 8000).trim();
  return text.length >= start.length + 200 ? text : null;
}
