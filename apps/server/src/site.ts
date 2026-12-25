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

// ---- the address on its website ----------------------------------------------------------------

/** Street types an Italian address starts with, as written ("v.le", "p.zza" and "loc." too) */
const STREET_TYPE = String.raw`(?:via|viale|v\.le|piazza|p\.zza|p\.za|piazzale|p\.le|corso|c\.so|largo|vicolo|strada|contr[aà]|contrada|localit[aà]|loc\.|borgo|galleria|riviera|calle|salita|frazione|fraz\.)`;

/**
 * A street address followed by a postcode: the type, a name without digits, the house number ("12", "5/A", "n. 3"),
 * then the five-digit CAP. The town after it is read word by word (townAfter).
 */
const ADDRESS = new RegExp(
  String.raw`(?<![\p{L}\p{N}])${STREET_TYPE}\s+[^\d\n|•·;:]{2,60}?[,\s]*(?:n[.°º]?\s*)?\d{1,4}(?:\s?\/\s?[\p{L}\p{N}]{1,3}|\p{L}(?![\p{L}]))?[\s,\-–—]*\d{5}(?!\d)[\s,\-–—]*`,
  'giu',
);

/** Small words inside a town's name ("Reggio nell'Emilia", "San Bonifacio", "Castel d'Azzano") */
const TOWN_JOINERS = new Set(['di', 'del', 'della', 'dei', 'delle', 'degli', 'de', 'in', 'nel', 'nella', 'sul', 'sulla', 'al', 'alla', 'e', 'a']);

/** Words that end the town: what footers write after it */
const AFTER_TOWN = /^(tel|telefono|fax|cell|email|e-mail|mail|pec|p\.?iva|piva|partita|c\.?f\.?|cf|cod|codice|italia|italy|cap|capitale|sede|rea|reg|registro|iscritta|copyright|privacy|cookie|info|orari|aperti|lun|mar|dal|tutti|all|www|http|https)\b/i;

/** The town right after the postcode: capitalised words, small joining words between them, at most five words */
function townAfter(tail: string): string | null {
  const words: string[] = [];
  for (const raw of tail.split(/\s+/)) {
    if (!raw) continue;
    // "Padova," or "Verona." ends it; a province in brackets or capitals ("(PD)", "VR") ends it too
    const word = raw.replace(/[,.;:)|]+$/, '');
    const ends = word !== raw;
    if (!word || /^\(/.test(word) || /^\p{Lu}{2}$/u.test(word) || AFTER_TOWN.test(word)) break;
    if (!/^[\p{L}'’.-]+$/u.test(word)) break;
    const joiner = TOWN_JOINERS.has(word.toLowerCase()) || /^(nell|dell|sull|d)['’]/i.test(word);
    if (!words.length && !/^\p{Lu}/u.test(word)) return null;
    if (words.length && !joiner && !/^\p{Lu}/u.test(word.replace(/^\p{L}+['’]/u, ''))) break;
    words.push(word);
    if (ends || words.length === 5) break;
  }
  while (words.length && TOWN_JOINERS.has(words.at(-1)!.toLowerCase())) words.pop();
  const town = words.join(' ');
  return town.length >= 2 ? town : null;
}

/** What is written just before an address says what it is: an operating site or a shop first, the legal seat last */
const rank = (before: string) =>
  /operativ|punto vendita|negozio|stabiliment|magazzin|filiale|showroom|dove siamo|ci trovi/i.test(before) ? 0
    : /legale|amministrativ|fiscale/i.test(before) ? 2 : 1;

/**
 * Street addresses written on a company's website with their postcode and town ("Via Roma 12, 35100 Padova"), as
 * written, at most three: an operating site or shop before the legal seat, the others in page order. Only what the
 * page says, never completed: the map is asked for them as they are.
 */
export function siteAddresses(text: string): string[] {
  const flat = text.replace(/[ \t\r\f\v ]+/g, ' ');
  const found: { address: string; rank: number; at: number }[] = [];
  for (const m of flat.matchAll(ADDRESS)) {
    const end = m.index + m[0].length;
    const town = townAfter(flat.slice(end, end + 60).split('\n')[0]!);
    if (!town) continue;
    const address = `${m[0]}${town}`.replace(/\s*\n\s*/g, ', ').replace(/\s+/g, ' ').trim();
    if (address.length > 160 || found.some((f) => normalize(f.address) === normalize(address))) continue;
    found.push({ address, rank: rank(flat.slice(Math.max(0, m.index - 60), m.index)), at: m.index });
  }
  return found.sort((a, b) => a.rank - b.rank || a.at - b.at).slice(0, 3).map((f) => f.address);
}
