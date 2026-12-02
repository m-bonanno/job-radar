import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { employerOf, placeName, searchText } from '../../../../shared/rules.ts';
import type { JobFacts } from '../../../../shared/types.ts';

// The list rules of the web UI (shared/rules.ts) as SQL functions, so the archive is filtered, sorted and
// paged here exactly as the UI filters the other lists (matchView.ts)

const factsOf = (v: SQLOutputValue): JobFacts | null => (typeof v === 'string' ? (JSON.parse(v) as JobFacts) : null);
const textOf = (v: SQLOutputValue): string | null => (typeof v === 'string' ? v : null);
const employerIn = (company: SQLOutputValue, facts: SQLOutputValue) => employerOf({ company: textOf(company), facts: factsOf(facts) });

/** The functions live in the connection, not in the file: registered each time a database is opened */
export function registerFunctions(db: DatabaseSync): void {
  db.function('jr_place', { deterministic: true }, (location) => placeName(textOf(location)));
  db.function('jr_search', { deterministic: true }, (title, company, location, facts) => searchText({
    title: textOf(title) ?? '', company: textOf(company), location: textOf(location), ...employerIn(company, facts),
  }));
  db.function('jr_named', { deterministic: true }, (company, facts) => (employerIn(company, facts).employer ? 1 : 0));
}
