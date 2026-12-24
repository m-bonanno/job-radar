import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  employerOf, hasAddress, isStaffingAgency, namesEmployer, passesWork, placeName, searcher, writesPay, type CountryFilter,
  type LanguageFilter, type ModeFilter,
} from '../../../../shared/rules.ts';
import { payRank, payView, underMinNet } from '../../../../shared/pay.ts';
import type { JobFacts, Match } from '../../../../shared/types.ts';
import { countryOf, postingLanguage, workModeOf } from '../workTags.ts';
import { requirementsOf } from '../../../../shared/requirements.ts';

// The list rules of the web UI (shared/rules.ts) as SQL functions, so the archive is filtered, sorted and
// paged here exactly as the UI filters the other lists (matchView.ts)

const factsOf = (v: SQLOutputValue): JobFacts | null => (typeof v === 'string' ? (JSON.parse(v) as JobFacts) : null);
const textOf = (v: SQLOutputValue): string | null => (typeof v === 'string' ? v : null);
const employerIn = (title: SQLOutputValue, company: SQLOutputValue, facts: SQLOutputValue) =>
  employerOf({ title: textOf(title), company: textOf(company), facts: factsOf(facts) });

/**
 * Best known workplace of a match row: typed by the user, the company on the map (one place, not a staffing
 * agency), the posting, the address on the employer's website, the employer's branch near the place the posting names, else the area. The match view and
 * jr_address work it out the same way (workplace.ts resolveWorkplace too).
 */
export function workplaceOf(r: Record<string, unknown>): Pick<Match, 'workAddress' | 'workSource'> {
  if (r.work_lat !== null && r.work_lat !== undefined) return { workAddress: r.work_address as string, workSource: 'manual' };
  const agency = isStaffingAgency(r.company as string | null);
  if (r.company_found === 1 && r.company_lat !== null && r.company_lat !== undefined && !agency) {
    return { workAddress: r.company_address as string, workSource: 'company' };
  }
  if (r.posting_lat !== null && r.posting_lat !== undefined) return { workAddress: r.posting_address as string, workSource: 'posting' };
  // Its own website's address, for an employer the map doesn't know (on the map as a chain, the site names its head office)
  if (r.company_found === 0 && r.company_site_lat !== null && r.company_site_lat !== undefined && !agency) {
    return { workAddress: r.company_site_address as string, workSource: 'site' };
  }
  if (r.branch_found === 1 && r.branch_lat !== null && r.branch_lat !== undefined && !agency) {
    return { workAddress: r.branch_address as string, workSource: 'branch' };
  }
  return { workAddress: null, workSource: 'area' };
}

/** The functions live in the connection, not in the file: registered each time a database is opened */
export function registerFunctions(db: DatabaseSync): void {
  db.function('jr_place', { deterministic: true }, (location) => placeName(textOf(location)));
  // The words are the same for every row of a search
  let search = { words: '', rank: searcher('') };
  db.function('jr_search', { deterministic: true }, (title, company, location, facts, description, typed) => {
    const words = textOf(typed) ?? '';
    if (words !== search.words) search = { words, rank: searcher(words) };
    return search.rank({
      title: textOf(title) ?? '', company: textOf(company), location: textOf(location), ...employerIn(title, company, facts),
    }, textOf(description));
  });
  // The quick filters (and "same score: the posting that names its employer first")
  db.function('jr_named', { deterministic: true }, (title, company, facts) => (namesEmployer(employerIn(title, company, facts)) ? 1 : 0));
  db.function('jr_address', { deterministic: true }, (
    work_lat, work_address, company_found, company_lat, company_address, company, posting_lat, posting_address,
    branch_found, branch_lat, branch_address, company_site_lat, company_site_address,
  ) => (hasAddress(workplaceOf({
    work_lat, work_address, company_found, company_lat, company_address, company, posting_lat, posting_address,
    branch_found, branch_lat, branch_address, company_site_lat, company_site_address,
  })) ? 1 : 0));
  // The language of a posting (#212), so a list carries two letters and not every description
  db.function('jr_lang', { deterministic: true }, (description) => postingLanguage(textOf(description)));
  // What the posting asks the person to have or be available for (#265), as JSON, for «ce l'hai / non ce l'hai»
  db.function('jr_asked', { deterministic: true }, (title, description) =>
    JSON.stringify(requirementsOf(`${textOf(title) ?? ''}\n${textOf(description) ?? ''}`)));
  // «Come si lavora», «Paese», «Lingue» (#223): the card's tags worked out as the match view does, the language
  // read only when that filter is on
  db.function('jr_work', { deterministic: true }, (facts, location, description, mode, country, lang) => {
    const f = factsOf(facts);
    const workMode = workModeOf(f, textOf(location));
    return passesWork({
      workMode, country: countryOf(textOf(location), workMode), facts: f,
      language: lang === 'all' ? null : postingLanguage(textOf(description)),
    }, { mode: mode as ModeFilter, country: country as CountryFilter, lang: lang as LanguageFilter }) ? 1 : 0;
  });
  db.function('jr_pay_written', { deterministic: true }, (salary, facts) =>
    (writesPay({ salary: textOf(salary), facts: factsOf(facts) }) ? 1 : 0));
  // Under the profile's «Netto minimo» (#266): 1 after the others in «Più adatti prima», as underMinNet says on the card
  db.function('jr_under_min_net', { deterministic: true }, (salary, facts, roles, title, contract, partTime, minNet) =>
    (underMinNet({
      salary: textOf(salary), facts: factsOf(facts), roles: typeof roles === 'string' ? (JSON.parse(roles) as string[]) : [],
      title: textOf(title) ?? undefined, contract: textOf(contract), partTime: partTime === 1,
    }, typeof minNet === 'number' ? minNet : null) === null ? 0 : 1));
  // The number «Stipendio più alto prima» sorts by: what the card's pay chip works out (payRank), NULL without one
  db.function('jr_pay_rank', { deterministic: true }, (salary, facts, roles, title, contract, partTime) =>
    payRank(payView({
      salary: textOf(salary), facts: factsOf(facts), roles: typeof roles === 'string' ? (JSON.parse(roles) as string[]) : [],
      title: textOf(title) ?? undefined, contract: textOf(contract), partTime: partTime === 1,
    })));
}
