import type { Activity, ActivityQueue, AiSetup, TransitImport } from './types.ts';

// The one line the strip under the header shows about the background work, and every line «Stato» shows (no
// side effects: the web app draws them, the server tests check them). Plain Italian: no "coda", "scoring" or "LLM".

/** The bar appears from this many postings in a round; fewer are a short line */
export const BAR_FROM = 5;

export interface ActivityLine {
  /**
   * What the line is about, the same while its text changes (a list key: «Stato» keeps the row and its bar
   * instead of drawing them again for every posting evaluated)
   */
  id: 'offline' | 'setup' | 'queue' | 'companies' | 'transit' | 'search' | 'done' | 'idle' | 'nosource' | `wait:${string}`;
  /** setup: a step still to take (amber), not a breakdown (bad, red) */
  tone: 'busy' | 'bad' | 'setup' | 'paused' | 'quiet' | 'offline';
  text: string;
  /** For narrow screens */
  short: string;
  /** Progress bar 0–100, null without a bar (99 at most until the round is really done) */
  percent: number | null;
  /** A pulsing dot: searching, no measurable progress */
  pulse: boolean;
  /** The longer wording for «Stato» */
  detail: string;
}

const annunci = (n: number) => (n === 1 ? '1 annuncio' : `${n} annunci`);

/** "meno di un minuto", "7 min", "25 min", "1 ora e 10 min", "2 ore" */
export function etaText(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  if (m <= 1) return 'meno di un minuto';
  if (m < 10) return `${m} min`;
  const r5 = Math.round(m / 5) * 5;
  if (r5 < 60) return `${r5} min`;
  const h = Math.floor(r5 / 60);
  const rest = r5 % 60;
  return `${h} ${h === 1 ? 'ora' : 'ore'}${rest ? ` e ${rest} min` : ''}`;
}

/** "LinkedIn", "Jooble e freehire", "3 siti" */
function sitesText(ids: string[], labels: Record<string, string>): string {
  const names = ids.map((id) => labels[id] ?? id);
  if (names.length <= 2) return names.join(' e ');
  return `${names.length} siti`;
}

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/**
 * The bus timetables being imported (Impostazioni → «Autobus»), for the strip, «Stato» and Impostazioni: what it is
 * doing, the short form, the bar while downloading. Null once it finished (Impostazioni says how it went).
 */
export function transitImportText(t: TransitImport): { text: string; short: string; percent: number | null } | null {
  const which = t.total > 1 ? ` (${t.done + 1} di ${t.total})` : '';
  if (t.phase === 'catalog') return { text: 'Cerco gli orari degli autobus della zona…', short: 'Orari degli autobus…', percent: null };
  if (t.phase === 'download') {
    const size = t.size ? `: ${mb(t.received)} di ${mb(t.size)}` : t.received ? `: ${mb(t.received)}` : '';
    return {
      text: `Scarico gli orari degli autobus di ${t.feed}${which}${size}`,
      short: 'Scarico gli orari degli autobus',
      percent: t.size ? Math.min(99, Math.floor((t.received / t.size) * 100)) : null,
    };
  }
  if (t.phase === 'read') return { text: `Leggo gli orari degli autobus di ${t.feed}${which}…`, short: 'Leggo gli orari degli autobus…', percent: null };
  return null;
}

const line = (id: ActivityLine['id'], tone: ActivityLine['tone'], text: string, short = text, percent: number | null = null,
  pulse = false, detail = text): ActivityLine => ({ id, tone, text, short, percent, pulse, detail });

/** What is still to install, for «Stato» (the strip says it shorter) */
const SETUP_DETAIL: Record<AiSetup, string> = {
  'no-ollama': "L'AI non è ancora installata: manca Ollama, il programma che la fa funzionare (o non è aperto). Si installa da Impostazioni → «Modello AI».",
  'no-model': "L'AI non è ancora installata: manca il modello che valuta gli annunci. Si scarica da Impostazioni → «Modello AI».",
};

/** The one who can fix what a member of the household can't (#248) */
const ASK = 'chi gestisce Job Radar';

/**
 * Nothing in progress: when the next search is; none when every source is off (nothing will happen by itself: a
 * member, who can't switch one on, is told whom to ask)
 */
function idleLine(a: Activity, clock: (iso: string) => string, manage = true): ActivityLine {
  if (!a.nextSearchAt) {
    return line('nosource', 'setup', manage ? 'Nessuna fonte accesa: non cerco annunci' : `Nessuna fonte accesa: chiedi a ${ASK}`,
      'Nessuna fonte accesa', null, false,
      'Nessuna fonte di annunci è accesa: Job Radar non cerca niente. Si accendono in Impostazioni → «Fonti degli annunci».');
  }
  const next = clock(a.nextSearchAt);
  return line('idle', 'quiet', `Tutto aggiornato · prossima ricerca alle ${next}`, 'Tutto aggiornato', null, false,
    `Niente in corso. Prossima ricerca alle ${next}.`);
}

/** Where the AI's errors send whoever manages Job Radar: on the page, Stato is a link (the web's StatusText) */
export const SEE_STATO = 'controlla in Stato';

/** The page lost Job Radar: the same words in the strip and in the banner over the page (App.tsx) */
export const OFFLINE_TEXT = 'Connessione persa: riprovo da solo';

/**
 * Everything happening, most important first, for «Stato». `clock` turns an ISO time into "15:40"; `setup` is what
 * is still to install before the AI works (the status's llm.setup): said first, in place of "the AI doesn't answer",
 * with the header's words («AI da installare»), or for a member (`manage` false) who installs it. Empty before the
 * first data arrives (nothing to say yet).
 */
export function activityLines(
  a: Activity | undefined, connected: boolean, labels: Record<string, string>, clock: (iso: string) => string, setup: AiSetup | null = null,
  manage = true,
): ActivityLine[] {
  if (!a) return [];
  if (!connected) return [line('offline', 'offline', OFFLINE_TEXT)];

  const lines: ActivityLine[] = [];
  const q = a.queue;
  const bar = q.total >= BAR_FROM;
  const percent = !bar ? null : q.done >= q.total ? 100 : Math.min(99, Math.floor((q.done / q.total) * 100));
  const searching = a.searching.length ? sitesText(a.searching, labels) : '';

  // Working means it was installed since the status was read: the live queue wins
  if (setup && q.phase !== 'working') {
    const waits = q.ready > 0 ? `: ${q.ready === 1 ? '1 annuncio aspetta' : `${q.ready} annunci aspettano`}` : '';
    lines.push(manage
      ? line('setup', 'setup', `AI da installare${waits}`, 'AI da installare', null, false, SETUP_DETAIL[setup])
      : line('setup', 'setup', `L'AI non è ancora pronta: la installa ${ASK}`, 'AI non ancora pronta', null, false, SETUP_DETAIL[setup]));
  } else if (q.phase === 'llm-down') {
    lines.push(line('queue', 'bad', `L'AI non risponde: ${q.ready === 1 ? '1 annuncio aspetta' : `${q.ready} annunci aspettano`}. Riprovo da solo.`,
      "L'AI non risponde: riprovo da solo", percent));
  } else if (q.phase === 'working') {
    if (!bar) {
      lines.push(line('queue', 'busy', q.ready === 1 ? "L'AI sta valutando un annuncio…" : `L'AI sta valutando ${q.ready} annunci…`));
    } else {
      const eta = q.etaMs !== null && q.ready >= 10 && q.done >= BAR_FROM ? ` · circa ${etaText(q.etaMs)}` : '';
      lines.push(line('queue', 'busy', `L'AI sta valutando gli annunci: ${q.done} di ${q.total}${eta}${searching ? ` · cerco su ${searching}` : ''}`,
        `L'AI valuta: ${q.done} di ${q.total}`, percent, false, `L'AI sta valutando gli annunci: ${q.done} di ${q.total}${eta}`));
    }
  }
  if (a.companies) {
    const { done, total } = a.companies;
    const pct = total >= BAR_FROM ? Math.min(99, Math.floor((done / total) * 100)) : null;
    lines.push(line('companies', 'busy', `Cerco informazioni sulle aziende: ${done} di ${total}`, `Aziende: ${done} di ${total}`, pct));
  }
  const transit = a.transit && transitImportText(a.transit);
  if (transit) lines.push(line('transit', 'busy', transit.text, transit.short, transit.percent, transit.percent === null));
  // While the AI works the strip already says "cerco su…"; «Stato» lists it on its own line
  if (searching) lines.push(line('search', 'busy', `Cerco nuovi annunci su ${searching}…`, undefined, null, true));
  if (q.phase === 'done' && q.done > 0) {
    lines.push(line('done', 'quiet', `Fatto: ${q.done === 1 ? '1 annuncio valutato' : `${q.done} annunci valutati`}`, undefined, bar ? 100 : null));
  }
  // Postings waiting on purpose: one entry per source (null: the AI will try again)
  for (const w of a.waiting.filter((x) => x.count > 0)) {
    const at = clock(w.until);
    const name = w.source ? labels[w.source] ?? w.source : null;
    lines.push(name
      ? line(`wait:${w.source}`, 'paused', `${annunci(w.count)} in attesa di ${name}: riprovo alle ${at}`, `${annunci(w.count)} in attesa: alle ${at}`,
        null, false, `${w.count === 1 ? `1 annuncio di ${name} aspetta` : `${w.count} annunci di ${name} aspettano`} la descrizione completa: riprovo alle ${at}.`)
      : line('wait:ai', 'paused', `${annunci(w.count)} da riprovare con l'AI alle ${at}`, `${annunci(w.count)} da riprovare: alle ${at}`, null, false,
        `L'AI non è riuscita a valutare ${annunci(w.count)}: riprovo alle ${at}.`));
  }
  if (!lines.length) lines.push(idleLine(a, clock, manage));
  return lines;
}

/**
 * The strip's line: the most important thing happening (null before the first data). Postings waiting on
 * purpose are normal, not work: «Stato» lists them, the strip says all is up to date meanwhile. `manage`: false for a
 * member of the household, who reads whom to ask about what only whoever manages Job Radar can fix.
 */
export function activityLine(
  a: Activity | undefined, connected: boolean, labels: Record<string, string>, clock: (iso: string) => string, setup: AiSetup | null = null,
  manage = true,
): ActivityLine | null {
  if (!a) return null;
  return activityLines(a, connected, labels, clock, setup, manage).find((l) => l.tone !== 'paused') ?? idleLine(a, clock, manage);
}

export type AiState = 'setup' | 'down' | 'working' | 'ready';

/**
 * The AI on this computer as the person reading needs it (#248). What is still to install (the status's llm.setup,
 * the same for the whole household) counts only while a profile they see has no AI at all (llm.noAi: every profile
 * for whoever manages Job Radar, their own for a member). When each of those uses the AI on the internet, nobody
 * waits for the AI here: nothing to install, and nothing "not answering" either.
 */
export function aiNeeded(llm: { setup: AiSetup | null; noAi: readonly string[]; healthy: boolean }): { setup: AiSetup | null; healthy: boolean } {
  if (llm.setup && !llm.noAi.length) return { setup: null, healthy: true };
  return { setup: llm.setup, healthy: llm.healthy };
}

/**
 * The AI as «Stato» and its tab show it: still to install, not answering, evaluating postings or ready. `phase` is
 * the live queue (pushed as it changes), `healthy` and `setup` the last check of the status.
 */
export function aiState(phase: ActivityQueue['phase'] | undefined, healthy: boolean, setup: AiSetup | null = null): AiState {
  if (setup && phase !== 'working') return 'setup';
  if (phase === 'llm-down' || !healthy) return 'down';
  return phase === 'working' ? 'working' : 'ready';
}
