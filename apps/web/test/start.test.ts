import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// What the page asks for before its first postings (#317): Impostazioni, Profilo and the first steps are in a file of
// their own (src/pages.ts), which App.tsx asks for later. One import too many brings them all back into the start

const src = new URL('../src/', import.meta.url);

/** The app's own files that come with this one: its imports, not those asked for later (`import()`) nor the types alone */
function comesWith(file: URL, seen = new Set<string>()): Set<string> {
  if (seen.has(file.href) || !existsSync(file)) return seen;
  seen.add(file.href);
  for (const [, from] of readFileSync(file, 'utf8').matchAll(/^(?:import|export) (?!type )[^;]*?'(\.[^']+\.tsx?)';/gm)) comesWith(new URL(from!, file), seen);
  return seen;
}
const names = (files: Set<string>) => [...files].map((f) => f.slice(f.lastIndexOf('/src/') + 5));

describe('the start of the page', () => {
  it('has the list, and not the pages opened now and then', () => {
    const start = names(comesWith(new URL('main.tsx', src)));
    assert.ok(start.includes('jobs/JobsView.tsx'));
    const later = names(comesWith(new URL('pages.ts', src))).filter((f) => /^(settings|status|profile)\/[A-Z].*View\.tsx$|^profile\/(NewProfile|FirstSteps)\.tsx$/.test(f));
    assert.ok(later.length >= 5, later.join(', '));
    assert.deepEqual(later.filter((f) => start.includes(f)), []);
  });
});
