import { createHash } from 'node:crypto';
import { VERSION } from './config.ts';
import { syncButtons } from './bot.ts';
import { chooseMatch, CHOSEN_BY_USER, createMatch, getJob, getMatch, onAnotherCard, ownerOf, setUserState, upsertJob, type MatchView } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { BlockedUrlError, readCapped, RefusedHostError, safeFetch } from './net.ts';
import { readPage } from './pages.ts';
import { wakeScorer } from './pipeline.ts';
import { askJson } from './scorer.ts';
import type { PageJob } from './sources/page.ts';
import { clip } from './text.ts';
import type { Profile, RawJob } from './types.ts';
import { distancesFor, neverRead } from './workplace.ts';

// A posting the user adds by hand: pasted text and/or a link, from any site (Subito, Indeed, a
// Facebook group, a newspaper). One page fetch when a link is given (the page the user chose, like
// opening it): its data checks and completes the pasted text. Sites that refuse automated reads
// (403) are not worked around: the pasted text is used instead. No area or keyword filters: the
// user picked this job; it is scored like any other. A profile with no AI at all (#229) adds a
// posting from its link only, with the page's own data as they are: pasted text needs an AI.

const USER_AGENT = `job-radar/${VERSION} (+https://github.com/m-bonanno/job-radar; link added by the user)`;

export interface ManualResult {
  match: MatchView;
  /** What happened, in Italian: page read or not, fields corrected */
  notes: string[];
}

/**
 * The linked page's data, or why it couldn't be read (an Italian sentence, without its full stop). LinkedIn, Jooble,
 * freehire and Adzuna are never asked (neverRead, workplace.ts), not even when the link only redirects there.
 */
async function fetchPage(url: string): Promise<{ page?: PageJob; why?: string }> {
  try {
    const res = await safeFetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
      timeoutMs: 20_000,
      refuse: neverRead,
    });
    if (!res.ok) return { why: `Il sito (${new URL(url).hostname}) non si lascia leggere in automatico` };
    if (!(res.headers.get('content-type') ?? '').includes('html')) return { why: 'Il link non porta a una pagina web' };
    return { page: await readPage('job', await readCapped(res, 2_000_000)) };
  } catch (err) {
    log('[manual] page:', err instanceof Error ? err.message : err);
    if (err instanceof RefusedHostError) return { why: 'Le pagine di LinkedIn, Jooble, freehire e Adzuna non si leggono in automatico' };
    if (err instanceof BlockedUrlError) return { why: `Questo link non si può aprire (${err.message})` };
    return { why: 'Non riesco ad aprire il link' };
  }
}

const FIELDS = [
  ['title', 'il titolo'], ['company', "l'azienda"], ['location', 'il luogo'], ['description', 'la descrizione'],
  ['contract', 'il contratto'], ['salary', 'lo stipendio'],
] as const;

/** «a, b e c» */
const listed = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0] ?? '');

/** What the page said and didn't say, in Italian, for a posting added without an AI (nothing checks its data) */
export function pageReport(page: PageJob): string[] {
  const found = FIELDS.filter(([key]) => page[key]).map(([, label]) => label);
  const missing = FIELDS.filter(([key]) => !page[key]).map(([, label]) => label);
  const notes = [`Senza AI uso solo i dati della pagina: ho letto ${listed(found)}.`];
  if (missing.length) notes.push(`La pagina non dice ${listed(missing)}.`);
  if (!page.structured) {
    notes.push("La pagina non ha i dati dell'annuncio in forma ordinata: titolo e testo sono quelli della pagina, controlla che siano giusti.");
  }
  return notes;
}

interface Extracted {
  title?: string;
  company?: string | null;
  location?: string | null;
  contract?: string | null;
  salary?: string | null;
  checks?: string[];
}

const SYSTEM = `You read one job posting that a person copied by hand, maybe with mistakes or missing parts, and
optionally the data read from the posting's web page. Extract the job's fields. When the PAGE DATA and the PASTED
TEXT disagree, trust the PAGE DATA and add a short Italian note to "checks" saying what was corrected (e.g. "Il luogo
è Rho, non Milano"). Use null for what neither says. Never invent. Reply with JSON only.`;

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', maxLength: 160 },
    company: { anyOf: [{ type: 'string', maxLength: 120 }, { type: 'null' }] },
    location: { anyOf: [{ type: 'string', maxLength: 120 }, { type: 'null' }] },
    contract: { anyOf: [{ type: 'string', maxLength: 80 }, { type: 'null' }] },
    salary: { anyOf: [{ type: 'string', maxLength: 80 }, { type: 'null' }] },
    checks: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 4 },
  },
  required: ['title', 'company', 'location', 'contract', 'salary', 'checks'],
};

/** The fields of a posting read from what the user gave */
type Fields = Pick<RawJob, 'title' | 'company' | 'location' | 'description' | 'postedAt' | 'salary' | 'contract'>;

/** Ends what a profile with no AI is told when its link gives no posting (Italian) */
const NO_AI_OTHER_LINK = "prova con il link dell'annuncio sul sito dell'azienda o dell'agenzia. Il testo copiato lo sa leggere solo un'AI.";

/** The posting as the AI reads it out of the pasted text, checked against the page's data; a sentence when it can't */
async function readWithAi(pasted: string, page: PageJob | undefined, notes: string[]): Promise<Fields | string> {
  const pageData = page
    ? `PAGE DATA\nTitle: ${page.title ?? '-'}\nCompany: ${page.company ?? '-'}\nLocation: ${page.location ?? '-'}\n`
      + `Contract: ${page.contract ?? '-'}\nSalary: ${page.salary ?? '-'}\nDescription:\n${clip(page.description ?? '-', 4000)}`
    : 'PAGE DATA: none';
  const out = await askJson<Extracted>(SYSTEM, `PASTED TEXT\n${clip(pasted || '(none)', 6000)}\n\n${pageData}`, 'manual_job', SCHEMA, 500);
  const title = out.title?.trim() || page?.title;
  if (!title) return "Non trovo il titolo dell'annuncio: incolla anche la prima riga dell'annuncio.";
  notes.push(...(out.checks ?? []).filter(Boolean));
  return {
    title,
    company: out.company?.trim() || page?.company,
    location: out.location?.trim() || page?.location,
    // The longer text is the better description: the page's when it was read, else what was pasted
    description: (page?.description?.length ?? 0) > pasted.length ? page!.description! : pasted,
    postedAt: page?.postedAt,
    salary: out.salary?.trim() || page?.salary,
    contract: out.contract?.trim() || page?.contract,
  };
}

/**
 * Adds the posting in `body` (`text` and/or `url`) for the profile, or says in Italian why it can't. `ai`: false for
 * a profile with no AI at all (withoutAi in scorer.ts): then only a link works, its page's data taken as they are.
 */
export async function addManualJob(profile: Profile, body: unknown, ai = true): Promise<ManualResult | string> {
  if (typeof body !== 'object' || body === null) return 'Dati non validi';
  const b = body as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 20_000) : '';
  let url = typeof b.url === 'string' ? b.url.trim() : '';
  // A link pasted into the text box
  if (!url && /^https?:\/\/\S+$/.test(text)) url = text;
  const pasted = text === url ? '' : text;
  if (url) {
    try {
      if (!/^https?:$/.test(new URL(url).protocol)) return 'Il link deve iniziare con http:// o https://';
    } catch {
      return 'Il link non è valido';
    }
  }
  if (!ai && !url) {
    return "Senza AI posso aggiungere un annuncio solo dal suo link: incolla il link della pagina dell'annuncio. Il testo copiato lo sa leggere solo un'AI.";
  }
  if (!url && pasted.length < 40) return "Incolla il testo dell'annuncio (o il suo link)";

  const notes: string[] = [];
  const { page, why } = url ? await fetchPage(url) : {};
  let fields: Fields;
  if (!ai) {
    if (why) return `${why}: ${NO_AI_OTHER_LINK}`;
    if (!page?.title) return `Da questa pagina non riesco a leggere l'annuncio senza AI: ${NO_AI_OTHER_LINK}`;
    notes.push(...pageReport(page));
    if (pasted) {
      notes.push(page.description
        ? 'Senza AI non leggo il testo che hai incollato: la descrizione è quella della pagina.'
        : 'La descrizione è il testo che hai incollato, così com\'è.');
    }
    fields = {
      title: page.title, company: page.company, location: page.location, description: page.description || pasted || undefined,
      postedAt: page.postedAt, salary: page.salary, contract: page.contract,
    };
  } else {
    if (why) {
      if (!pasted) return `${why}: incolla il testo dell'annuncio.`;
      notes.push(`${why}: uso il testo che hai incollato.`);
    }
    if (!pasted && !page?.description) return 'Dalla pagina non riesco a leggere l\'annuncio: incolla il suo testo.';
    if (page) notes.push(`Ho letto la pagina dell'annuncio${pasted ? ' e controllato i dati che hai incollato' : ''}.`);
    const read = await readWithAi(pasted, page, notes);
    if (typeof read === 'string') return read;
    fields = read;
  }

  // With sign-in at home the same link added by two people is two postings: each reads only what they pasted. One added
  // before that keeps its card
  const id = createHash('sha1').update(url || pasted).digest('hex').slice(0, 16);
  const owner = ownerOf(profile.id);
  const raw: RawJob = {
    source: 'manual',
    sourceId: !owner || getMatch(`manual:${id}`, profile.id) ? id
      : createHash('sha256').update(`${owner}${url || pasted}`).digest('hex').slice(0, 16),
    title: fields.title,
    company: fields.company,
    location: fields.location,
    description: fields.description,
    url,
    postedAt: fields.postedAt,
    salary: fields.salary,
    contract: fields.contract,
  };
  const { row, twinUpdated } = upsertJob(raw);
  // Already found by a source (same title and company): that job is the one to score, with this text when
  // the source gave only an excerpt
  const job = row.duplicate_of ? getJob(row.duplicate_of) ?? row : row;
  if (job.id !== row.id) {
    notes.push(twinUpdated
      ? `Lo avevamo già trovato da un'altra fonte, ma solo in parte: ora ha il testo completo${ai ? " e l'AI lo valuta di nuovo" : ''}.`
      : 'Lo avevamo già trovato da un\'altra fonte: lo trovi nella lista.');
  } else if (onAnotherCard(row, profile.id, false)) {
    notes.push('Lo avevi già nella lista, trovato da un\'altra fonte: questo è a parte, con il testo che hai aggiunto tu.');
  }
  createMatch(job.id, profile.id, CHOSEN_BY_USER, null);
  // The user chose this job: the rule filters that discarded the source's copy don't apply
  if (getMatch(job.id, profile.id)?.status === 'filtered') {
    chooseMatch(job.id, profile.id);
    notes.push(ai
      ? 'Le regole del profilo lo avevano escluso: ora lo valuta l\'AI, perché l\'hai scelto tu.'
      : 'Le regole del profilo lo avevano escluso: ora è tra gli annunci da vedere, perché l\'hai scelto tu.');
  }
  // Marked as expired, and added again: it is open again, so back in «Da vedere»
  if (getMatch(job.id, profile.id)?.userState === 'expired') {
    setUserState(job.id, profile.id, 'new');
    void syncButtons(job.id, profile.id);
    notes.push('L\'avevi segnato come scaduto: ora è di nuovo tra gli annunci da vedere.');
  }
  // No AI will score it, which is what works the distance out otherwise: from what is stored, as after a search (#227)
  if (ai) wakeScorer();
  else void distancesFor(profile.id, [job.id]);
  broadcast('jobs', { profileId: profile.id });
  const match = getMatch(job.id, profile.id);
  if (!match) return 'Annuncio non salvato: riprova';
  return { match, notes };
}
