import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  employerOf, hasAddress, isStaffingAgency, namesEmployer, placeName, searchText, writesPay,
} from '../../../../shared/rules.ts';
import { payRank, payView } from '../../../../shared/pay.ts';
import type { JobFacts, Match } from '../../../../shared/types.ts';

// The list rules of the web UI (shared/rules.ts) as SQL functions, so the archive is filtered, sorted and
// paged here exactly as the UI filters the other lists (matchView.ts)

const factsOf = (v: SQLOutputValue): JobFacts | null => (typeof v === 'string' ? (JSON.parse(v) as JobFacts) : null);
const textOf = (v: SQLOutputValue): string | null => (typeof v === 'string' ? v : null);
const employerIn = (company: SQLOutputValue, facts: SQLOutputValue) => employerOf({ company: textOf(company), facts: factsOf(facts) });

/**
 * Best known workplace of a match row: typed by the user, the company on the map (not a staffing agency), the
 * posting, else the area. The match view and jr_address work it out the same way.
 */
export function workplaceOf(r: Record<string, unknown>): Pick<Match, 'workAddress' | 'workSource'> {
  if (r.work_lat !== null && r.work_lat !== undefined) return { workAddress: r.work_address as string, workSource: 'manual' };
  if (r.company_found === 1 && r.company_lat !== null && !isStaffingAgency(r.company as string | null)) {
    return { workAddress: r.company_address as string, workSource: 'company' };
  }
  if (r.posting_lat !== null && r.posting_lat !== undefined) return { workAddress: r.posting_address as string, workSource: 'posting' };
  return { workAddress: null, workSource: 'area' };
}

/** The functions live in the connection, not in the file: registered each time a database is opened */
export function registerFunctions(db: DatabaseSync): void {
  db.function('jr_place', { deterministic: true }, (location) => placeName(textOf(location)));
  db.function('jr_search', { deterministic: true }, (title, company, location, facts) => searchText({
    title: textOf(title) ?? '', company: textOf(company), location: textOf(location), ...employerIn(company, facts),
  }));
  // The quick filters (and "same score: the posting that names its employer first")
  db.function('jr_named', { deterministic: true }, (company, facts) => (namesEmployer(employerIn(company, facts)) ? 1 : 0));
  db.function('jr_address', { deterministic: true }, (
    work_lat, work_address, company_found, company_lat, company_address, company, posting_lat, posting_address,
  ) => (hasAddress(workplaceOf({
    work_lat, work_address, company_found, company_lat, company_address, company, posting_lat, posting_address,
  })) ? 1 : 0));
  db.function('jr_pay_written', { deterministic: true }, (salary, facts) =>
    (writesPay({ salary: textOf(salary), facts: factsOf(facts) }) ? 1 : 0));
  // The number «Stipendio più alto prima» sorts by: what the card's pay chip works out (payRank), NULL without one
  db.function('jr_pay_rank', { deterministic: true }, (salary, facts, roles, title, contract, partTime) =>
    payRank(payView({
      salary: textOf(salary), facts: factsOf(facts), roles: typeof roles === 'string' ? (JSON.parse(roles) as string[]) : [],
      title: textOf(title) ?? undefined, contract: textOf(contract), partTime: partTime === 1,
    })));
}
