// Invented postings and list filters for the tests of the job lists (matches.ts, lists.ts)
import type { Match } from '../../../shared/types.ts';
import type { Filters } from '../src/lib/matches.ts';

const now = new Date().toISOString();

/** A scored posting in "Da vedere", found just now; `m` overrides any field */
export const match = (m: Partial<Match>): Match => ({
  jobId: 'j1', profileId: 'p', source: 'freehire', title: 'Segretario/a', company: 'Rossi srl', location: 'Rho',
  url: 'https://example.com/1', postedAt: null, salary: null, contract: null, firstSeenAt: now, applyBy: null, closedAt: null, openCheck: null, status: 'scored',
  filterReason: null, score: 80, track: 'main', reasons: [], redFlags: [], error: null, userState: 'new', application: null,
  notifiedAt: null, via: null, trust: 75, trustNotes: [], anonymous: false, companyAddress: null, employer: 'Rossi srl', publisher: null, employerAbout: null,
  companyAbout: null, companySite: null, companyWiki: null, companyBraveAt: null, companyPostings: 1, telegramMessageId: null, retryAfter: null,
  roles: [], facts: null, workMode: null, country: null, language: null, pay: null, distanceKm: null, distancePrecise: false, workAddress: null, workSource: 'area', workArea: null,
  busMinutes: null, busApprox: false, busWalk: false, partTime: false, excerpt: false, rating: null, tasteShift: 0, tasteNote: '',
  ...m,
});

/** The filters of "Da vedere" as a new profile has them; `f` overrides any */
export const filters = (f: Partial<Filters> = {}): Filters => ({
  bucket: 'inbox', sort: 'score', since: null, minScore: 50, track: 'all', place: 'all', query: '', hideFluff: true, maxKm: 0, ...f,
});
