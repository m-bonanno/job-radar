import { extractContacts } from '../../../shared/contacts.ts';
import { normalize } from './text.ts';

// The employer's own website as named in a posting (no network here: about.ts reads it)

/** Mail providers, certified mail and job sites: their domain says nothing about the company */
const NOT_A_COMPANY_SITE = /(^|\.)(gmail|googlemail|libero|hotmail|outlook|live|yahoo|icloud|me|virgilio|tiscali|alice|tin|fastwebnet|email|inwind|aruba|arubapec|pec|legalmail|postecert|poste|linkedin|facebook|instagram|indeed|jooble|freehire|infojobs|subito|bakeca|google|bit|forms|wa|whatsapp|teamtailor|workday|myworkdayjobs|inrecruiting|lever|greenhouse|smartrecruiters|recruitee|personio|bamboohr|zohorecruit|jobs|lavoro|monster|glassdoor|kijiji|trovit|helplavoro|ilmiolavoro|cliclavoro|simplyhired|recruit|jobeka|jobsora|careerjet|talent|jobrapido|adzuna|jobted|jobleads|jobbydoo|whatjobs|jobisjob|bebee|offertelavoro|infolavoro|lavorare)\.[a-z.]+$/i;

/** A mail provider or a job site: what it says is about postings or people, not about a company */
export const isNotCompanySite = (host: string) => NOT_A_COMPANY_SITE.test(host);

/** Words many company names share: a domain with one of them says nothing */
const GENERIC = new Set([
  'srls', 'group', 'gruppo', 'italia', 'italy', 'studio', 'centro', 'servizi', 'service', 'services', 'societa', 'azienda',
  'agenzia', 'consulting', 'impresa', 'cooperativa', 'sociale', 'associati', 'partners', 'solutions', 'store', 'shop',
]);

const LEGAL = new Set(['srl', 'srls', 'spa', 'snc', 'sas', 'sapa', 'scarl', 'scrl', 'sa', 'soc']);

/** Distinctive words of a name, to compare with a domain ("Studio Bianchi srl" → bianchi) */
const nameTokens = (name: string) => normalize(name).split(' ').filter((t) => t.length >= 4 && !GENERIC.has(t));

/** The company's own domain, when the posting's email or a link in it names one that matches the company */
export function companyDomain(company: string, text: string): string | undefined {
  const fromMail = extractContacts(text).emails.map((e) => e.split('@')[1]!);
  const fromLinks = [...text.matchAll(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:it|com|eu|net|org|biz|info))\b/gi)]
    .map((m) => m[1]!.toLowerCase());
  const tokens = nameTokens(company);
  // The whole name run together ("Gi Group" → gigroup), for short names without a distinctive word
  const compact = normalize(company).split(' ').filter((t) => !LEGAL.has(t)).join('');
  if (compact.length >= 5) tokens.push(compact);
  for (const domain of [...fromMail, ...fromLinks]) {
    const host = domain.replace(/^www\./, '');
    if (NOT_A_COMPANY_SITE.test(host)) continue;
    const label = host.split('.').slice(0, -1).join('').replace(/-/g, '');
    if (tokens.some((t) => label.includes(t))) return host;
  }
  return undefined;
}

/**
 * Is this page title about the company? The same name, or one starting with the other when the shorter
 * has two words or more ("Gi Group" / "Gi Group Holding"); a one-word name must match exactly
 * ("Atlas" is not "Atlas Copco").
 */
export function titleMatches(company: string, title: string): boolean {
  const strip = (n: string) => normalize(n).split(' ').filter((t) => t && !LEGAL.has(t));
  const [a, b] = [strip(company), strip(title)];
  const [as, bs] = [a.join(' '), b.join(' ')];
  if (as.length < 4 || bs.length < 4) return false;
  if (as === bs) return true;
  const shorter = a.length <= b.length ? a : b;
  return shorter.length >= 2 && (bs.startsWith(`${as} `) || as.startsWith(`${bs} `));
}
