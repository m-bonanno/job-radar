import { SOURCE_LABEL } from '../../../../shared/sources.ts';
import type { Match } from '../api.ts';
import { timeAgo } from './format.ts';

// Whether a posting is still open, as its card says it: the last day to apply its source states, and in «Scaduti»
// why it is there (closed at the source, its last day past, or marked by the user). The server moves postings
// there by itself (apps/server/src/expiry.ts); these are only the words.

/** A short label on the card, and the sentence of its tooltip */
export interface CardTag {
  text: string;
  title: string;
}

type Open = Pick<Match, 'userState' | 'applyBy' | 'closedAt'>;

const pad = (n: number) => String(n).padStart(2, '0');
/** Today on this device (YYYY-MM-DD), as the last day to apply is written */
export const today = (now = Date.now()): string => {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** «12 dic» and «12 dicembre» for a YYYY-MM-DD day */
const day = (d: string, month: 'short' | 'long' = 'short') =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('it-IT', { day: 'numeric', month, timeZone: 'UTC' });
/** The local day of a moment (ISO) */
const dayOf = (iso: string) => today(Date.parse(iso));
// With its article: «il 14 dic», «al 14 dicembre», «dal 14 dicembre», but «l'8», «all'11», «dall'1» (uno, otto, undici)
const elided = (d: string) => ['01', '08', '11'].includes(d.slice(8, 10));
const onDay = (d: string) => (elided(d) ? `l'${day(d)}` : `il ${day(d)}`);
const untilDay = (d: string) => (elided(d) ? `all'${day(d, 'long')}` : `al ${day(d, 'long')}`);
const sinceDay = (d: string) => (elided(d) ? `dall'${day(d, 'long')}` : `dal ${day(d, 'long')}`);

/** The last day to apply on a posting still to decide on (not in «Scaduti», not applied for), when stated */
export function deadlineTag(m: Open, now = Date.now()): CardTag | null {
  if (!m.applyBy || m.userState === 'expired' || m.userState === 'applied') return null;
  const t = today(now);
  if (m.applyBy > t) return { text: `Candidati entro ${onDay(m.applyBy)}`, title: `L'annuncio accetta candidature fino ${untilDay(m.applyBy)}` };
  if (m.applyBy === t) return { text: 'Ultimo giorno per candidarti', title: "Oggi è l'ultimo giorno in cui l'annuncio accetta candidature" };
  return { text: `Termine passato: ${day(m.applyBy)}`, title: `L'annuncio accettava candidature fino ${untilDay(m.applyBy)}` };
}

/**
 * The last day to apply among the facts in «Dettagli», whatever the posting's state (#248): «24 dicembre», «oggi, 10
 * dicembre», «1 dicembre (passato)». Null when the posting states none
 */
export function applyByText(m: Pick<Match, 'applyBy'>, now = Date.now()): string | null {
  if (!m.applyBy) return null;
  const t = today(now);
  const long = day(m.applyBy, 'long');
  return m.applyBy === t ? `oggi, ${long}` : m.applyBy < t ? `${long} (passato)` : long;
}

/** Why a posting is in «Scaduti»: closed at its source, its last day to apply past, or marked as such */
export function expiredTag(m: Open, now = Date.now()): CardTag | null {
  if (m.userState !== 'expired') return null;
  if (m.closedAt) {
    const on = dayOf(m.closedAt);
    return { text: `Chiuso ${onDay(on)}`, title: `Il sito che lo pubblicava lo dà per chiuso ${sinceDay(on)}` };
  }
  if (m.applyBy && m.applyBy < today(now)) {
    return { text: `Scaduto ${onDay(m.applyBy)}`, title: `L'annuncio accettava candidature fino ${untilDay(m.applyBy)}` };
  }
  return { text: 'Scaduto', title: 'Segnato come scaduto' };
}

/**
 * Whether the source still lists a posting (#240): «controllato 2 h fa» when it last did (its title, «Adzuna lo
 * mostrava ancora 2 h fa», is on the source line in «Dettagli», #248), or «Forse scaduto» since it no longer finds it
 * (the card's status tag). Nothing in «Scaduti» (that tag says why) or when never asked.
 */
export function openCheckTag(m: Pick<Match, 'userState' | 'openCheck'>, now = Date.now()): (CardTag & { gone: boolean }) | null {
  const c = m.openCheck;
  if (!c || m.userState === 'expired') return null;
  const source = SOURCE_LABEL[c.source] ?? c.source;
  if (c.missingSince) {
    return {
      gone: true, text: 'Forse scaduto',
      title: `${source} non lo trova più ${sinceDay(dayOf(c.missingSince))}: forse è scaduto. Se aprendolo non c'è più, premi «Segna come scaduto».`,
    };
  }
  if (!c.listedAt) return null;
  return { gone: false, text: `controllato ${timeAgo(c.listedAt, now)}`, title: `${source} lo mostrava ancora ${timeAgo(c.listedAt, now)}` };
}
