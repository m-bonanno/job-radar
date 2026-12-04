import { transitImportText } from '../../../../shared/activity.ts';
export { TRANSIT_MAX_FEEDS as MAX_FEEDS } from '../../../../shared/rules.ts';
import type { TransitFeed, TransitFeedsState, TransitImport } from '../api.ts';

// Impostazioni → «Autobus» (#111): the words of the page, out of the component so they can be tested.

/** «Bus di Esempio · Urbano» (the feed's own name only when it says more than the company's) */
export const feedTitle = (f: TransitFeed): string => (f.name && f.name !== f.provider ? `${f.provider} · ${f.name}` : f.provider);

/** «30 giugno 2027» */
export const dayText = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * The timetable in use, in one sentence; `manual` when it was imported by hand (`npm run transit:import`), which
 * the timetables chosen here would replace
 */
export function currentText(s: TransitFeedsState): { text: string; manual: boolean } {
  const c = s.current;
  if (!c) return { text: 'Nessun orario degli autobus: negli annunci «Come arrivare» non compare.', manual: false };
  const until = `validi fino al ${dayText(c.validTo)}`;
  if (!c.byApp) return { text: `Orari in uso, importati a mano: ${c.sources.join('; ')}, ${until}.`, manual: true };
  const names = s.chosen.length ? s.chosen.map(feedTitle).join(', ') : c.sources.join('; ');
  return { text: `Orari in uso: ${names}, ${until} (${c.trips.toLocaleString('it-IT')} corse nei dintorni di casa).`, manual: false };
}

/** How the last import goes or went: running (with its bar), done or failed; null when there is nothing to say */
export function jobText(job: TransitImport | null): { text: string; tone: 'busy' | 'ok' | 'bad'; percent: number | null } | null {
  if (!job) return null;
  const running = transitImportText(job);
  if (running) return { text: running.text, tone: 'busy', percent: running.percent };
  if (job.phase === 'failed') return { text: `Non è riuscito: ${job.error ?? 'errore sconosciuto'}. Gli orari di prima restano.`, tone: 'bad', percent: null };
  return { text: 'Orari pronti: «Come arrivare» li usa già.', tone: 'ok', percent: null };
}

/** Whether an import is running (the page asks again until it ends) */
export const importing = (job: TransitImport | null): boolean => Boolean(job && transitImportText(job));

/** What the catalogue says of the licence, when it gives no page */
export const NO_LICENSE = "Licenza non indicata nel catalogo: è sul sito dell'azienda.";
