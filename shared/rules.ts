// Thresholds and helpers shared by the server (filters, Telegram) and the web UI (labels, colours)

import type { Match } from './types.ts';

export type Level = 'high' | 'mid' | 'low';

/** Trust below this: the posting looks vague, lead-gen or scam-like (hidden, never sent) */
export const TRUST_MIN = 40;
/** Trust from this up: the posting looks genuine */
export const TRUST_HIGH = 70;

export const trustLevel = (trust: number): Level => (trust >= TRUST_HIGH ? 'high' : trust >= TRUST_MIN ? 'mid' : 'low');
/** Short label for a posting's trust level (UI) */
export const TRUST_LABEL: Record<Level, string> = { high: 'Affidabile', mid: 'Da verificare', low: 'Sospetto' };
/** Adjective for "Affidabilità ..." (Telegram messages) */
export const TRUST_ADJECTIVE: Record<Level, string> = { high: 'alta', mid: 'media', low: 'bassa' };

/** Score from this up: a great fit */
export const SCORE_GREAT = 75;
/** Score from this up: worth a look */
export const SCORE_OK = 50;

export const scoreLevel = (score: number): Level => (score >= SCORE_GREAT ? 'high' : score >= SCORE_OK ? 'mid' : 'low');

/** Max jobs sent by one "resend the best" request */
export const RESEND_MAX = 15;
/** Seconds between two Telegram messages (Telegram allows ~20 per minute in a channel) */
export const RESEND_SPACING_S = 3;
/** Window for counting other postings by the same company */
export const COMPANY_WINDOW_DAYS = 21;

/** Google Maps search (no API key needed) */
export function mapsSearchUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** Map link for a job: the company address when known, else company and location */
export function jobMapsUrl(m: Pick<Match, 'companyAddress' | 'company' | 'location'>): string | undefined {
  const query = m.companyAddress ?? [m.company, m.location].filter(Boolean).join(', ');
  return query ? mapsSearchUrl(query) : undefined;
}
