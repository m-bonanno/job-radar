import type { Activity } from './types.ts';

// The one line the strip under the header shows about the background work (no side effects: the web
// app draws it, the server tests check it). Plain Italian: no "coda", "scoring" or "LLM".

/** The bar appears from this many postings in a round; fewer are a short line */
export const BAR_FROM = 5;

export interface ActivityLine {
  tone: 'busy' | 'bad' | 'paused' | 'quiet' | 'offline';
  text: string;
  /** For narrow screens */
  short: string;
  /** Progress bar 0–100, null without a bar (99 at most until the round is really done) */
  percent: number | null;
  /** A pulsing dot: searching, no measurable progress */
  pulse: boolean;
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

/**
 * The line for the activity. `clock` turns an ISO time into "15:40". Null before the first data
 * arrives (nothing to say yet).
 */
export function activityLine(a: Activity | undefined, connected: boolean, labels: Record<string, string>, clock: (iso: string) => string): ActivityLine | null {
  if (!a) return null;
  const line = (tone: ActivityLine['tone'], text: string, short = text, percent: number | null = null, pulse = false): ActivityLine =>
    ({ tone, text, short, percent, pulse });
  if (!connected) return line('offline', 'Non connesso: riprovo da solo');

  const q = a.queue;
  const bar = q.total >= BAR_FROM;
  const percent = !bar ? null : q.done >= q.total ? 100 : Math.min(99, Math.floor((q.done / q.total) * 100));
  const searching = a.searching.length ? sitesText(a.searching, labels) : '';

  if (q.phase === 'llm-down') {
    return line('bad', `L'AI non risponde: ${q.ready === 1 ? '1 annuncio aspetta' : `${q.ready} annunci aspettano`}. Riprovo da solo.`,
      "L'AI non risponde: riprovo da solo", percent);
  }
  if (q.phase === 'working') {
    if (!bar) {
      const text = q.ready === 1 ? "L'AI sta valutando un annuncio…" : `L'AI sta valutando ${q.ready} annunci…`;
      return line('busy', text);
    }
    const eta = q.etaMs !== null && q.ready >= 10 && q.done >= BAR_FROM ? ` · circa ${etaText(q.etaMs)}` : '';
    return line('busy', `L'AI sta valutando gli annunci: ${q.done} di ${q.total}${eta}${searching ? ` · cerco su ${searching}` : ''}`,
      `L'AI valuta: ${q.done} di ${q.total}`, percent);
  }
  if (a.companies) {
    const { done, total } = a.companies;
    const pct = total >= BAR_FROM ? Math.min(99, Math.floor((done / total) * 100)) : null;
    return line('busy', `Cerco informazioni sulle aziende: ${done} di ${total}`, `Aziende: ${done} di ${total}`, pct);
  }
  if (searching) return line('busy', `Cerco nuovi annunci su ${searching}…`, undefined, null, true);
  if (q.phase === 'done' && q.done > 0) {
    return line('quiet', `Fatto: ${q.done === 1 ? '1 annuncio valutato' : `${q.done} annunci valutati`}`, undefined, bar ? 100 : null);
  }
  const waiting = a.waiting.filter((w) => w.count > 0);
  if (waiting.length) {
    const count = waiting.reduce((n, w) => n + w.count, 0);
    const sources = [...new Set(waiting.map((w) => w.source))];
    const from = sources.length === 1 && sources[0] ? ` di ${labels[sources[0]] ?? sources[0]}` : '';
    return line('paused', `${annunci(count)} in attesa${from}: riprovo alle ${clock(waiting[0]!.until)}`,
      `${annunci(count)} in attesa: alle ${clock(waiting[0]!.until)}`);
  }
  return line('quiet', `Tutto aggiornato${a.nextSearchAt ? ` · prossima ricerca alle ${clock(a.nextSearchAt)}` : ''}`, 'Tutto aggiornato');
}
