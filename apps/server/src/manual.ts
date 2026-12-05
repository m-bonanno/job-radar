import { createHash } from 'node:crypto';
import { VERSION } from './config.ts';
import { syncButtons } from './bot.ts';
import { chooseMatch, CHOSEN_BY_USER, createMatch, getJob, getMatch, setUserState, upsertJob, type MatchView } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { BlockedUrlError, readCapped, safeFetch } from './net.ts';
import { wakeScorer } from './pipeline.ts';
import { askJson } from './scorer.ts';
import { readJobPage, type PageJob } from './sources/page.ts';
import type { Profile, RawJob } from './types.ts';

// A posting the user adds by hand: pasted text and/or a link, from any site (Subito, Indeed, a
// Facebook group, a newspaper). One page fetch when a link is given (the page the user chose, like
// opening it): its data checks and completes the pasted text. Sites that refuse automated reads
// (403) are not worked around: the pasted text is used instead. No area or keyword filters: the
// user picked this job; it is scored like any other.

const USER_AGENT = `job-radar/${VERSION} (+https://github.com/m-bonanno/job-radar; link added by the user)`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export interface ManualResult {
  match: MatchView;
  /** What happened, in Italian: page read or not, fields corrected */
  notes: string[];
}

async function fetchPage(url: string): Promise<{ page?: PageJob; note?: string }> {
  try {
    const res = await safeFetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
      timeoutMs: 20_000,
    });
    if (!res.ok) {
      return { note: `Il sito (${new URL(url).hostname}) non si lascia leggere in automatico: uso il testo che hai incollato.` };
    }
    if (!(res.headers.get('content-type') ?? '').includes('html')) return { note: 'Il link non porta a una pagina web.' };
    return { page: readJobPage(await readCapped(res, 2_000_000)) };
  } catch (err) {
    log('[manual] page:', err instanceof Error ? err.message : err);
    if (err instanceof BlockedUrlError) return { note: `Questo link non si può aprire (${err.message}): uso il testo che hai incollato.` };
    return { note: 'Non riesco ad aprire il link: uso il testo che hai incollato.' };
  }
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

export async function addManualJob(profile: Profile, body: unknown): Promise<ManualResult | string> {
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
  if (!url && pasted.length < 40) return "Incolla il testo dell'annuncio (o il suo link)";

  const notes: string[] = [];
  const { page, note } = url ? await fetchPage(url) : {};
  if (note) notes.push(note);
  if (!pasted && !page?.description) return note ?? 'Dalla pagina non riesco a leggere l\'annuncio: incolla il suo testo.';
  if (page) notes.push(`Ho letto la pagina dell'annuncio${pasted ? ' e controllato i dati che hai incollato' : ''}.`);

  const pageData = page
    ? `PAGE DATA\nTitle: ${page.title ?? '-'}\nCompany: ${page.company ?? '-'}\nLocation: ${page.location ?? '-'}\n`
      + `Contract: ${page.contract ?? '-'}\nSalary: ${page.salary ?? '-'}\nDescription:\n${clip(page.description ?? '-', 4000)}`
    : 'PAGE DATA: none';
  const out = await askJson<Extracted>(SYSTEM, `PASTED TEXT\n${clip(pasted || '(none)', 6000)}\n\n${pageData}`, 'manual_job', SCHEMA, 500);
  const title = out.title?.trim() || page?.title;
  if (!title) return "Non trovo il titolo dell'annuncio: incolla anche la prima riga dell'annuncio.";
  notes.push(...(out.checks ?? []).filter(Boolean));

  // The longer text is the better description: the page's when it was read, else what was pasted
  const description = (page?.description?.length ?? 0) > pasted.length ? page!.description! : pasted;
  const raw: RawJob = {
    source: 'manual',
    sourceId: createHash('sha1').update(url || pasted).digest('hex').slice(0, 16),
    title,
    company: out.company?.trim() || page?.company,
    location: out.location?.trim() || page?.location,
    description,
    url,
    postedAt: page?.postedAt,
    salary: out.salary?.trim() || page?.salary,
    contract: out.contract?.trim() || page?.contract,
  };
  const { row, twinUpdated } = upsertJob(raw);
  // Already found by a source (same title and company): that job is the one to score, with this text when
  // the source gave only an excerpt
  const job = row.duplicate_of ? getJob(row.duplicate_of) ?? row : row;
  if (job.id !== row.id) {
    notes.push(twinUpdated
      ? 'Lo avevamo già trovato da un\'altra fonte, ma solo in parte: ora ha il testo completo e l\'AI lo valuta di nuovo.'
      : 'Lo avevamo già trovato da un\'altra fonte: lo trovi nella lista.');
  }
  createMatch(job.id, profile.id, CHOSEN_BY_USER, null);
  // The user chose this job: the rule filters that discarded the source's copy don't apply
  if (getMatch(job.id, profile.id)?.status === 'filtered') {
    chooseMatch(job.id, profile.id);
    notes.push('Le regole del profilo lo avevano escluso: ora lo valuta l\'AI, perché l\'hai scelto tu.');
  }
  // Marked as expired, and added again: it is open again, so back in «Da vedere»
  if (getMatch(job.id, profile.id)?.userState === 'expired') {
    setUserState(job.id, profile.id, 'new');
    void syncButtons(job.id, profile.id);
    notes.push('L\'avevi segnato come scaduto: ora è di nuovo tra gli annunci da vedere.');
  }
  wakeScorer();
  broadcast('jobs', { profileId: profile.id });
  const match = getMatch(job.id, profile.id);
  if (!match) return 'Annuncio non salvato: riprova';
  return { match, notes };
}
