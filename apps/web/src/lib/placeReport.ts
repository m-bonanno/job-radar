// «Posizione sbagliata?» (#110): the report on a job, and how Stato shows the reports and the distances' numbers.
// No DOM here: tested in Node (apps/web/test).

import { PLACE_MIN_SCORE, PLACE_REPORT_KEPT_DAYS } from '../../../../shared/rules.ts';
import { SOURCES } from '../../../../shared/sources.ts';
import type { SourceId } from '../../../../shared/types.ts';
import type { HomePoint, Match, PlaceNumbers, PlaceReport, PlaceReportInput, PlaceSource } from '../api.ts';

export type Wrong = Pick<PlaceReportInput, 'place' | 'km' | 'bus'>;

/** What can be wrong, in the form's order (the bus only where the card shows a bus time) */
export const WRONG_LABEL: Record<keyof Wrong, string> = {
  place: 'Il posto di lavoro',
  km: 'I km da casa',
  bus: 'Il tempo per arrivarci',
};

/** The choices the form offers for a job: the bus only when its card shows a time */
export function wrongChoices(m: Pick<Match, 'busMinutes'>, busShown: boolean): (keyof Wrong)[] {
  return busShown && m.busMinutes !== null ? ['place', 'km', 'bus'] : ['place', 'km'];
}

export const anyWrong = (w: Wrong): boolean => w.place || w.km || w.bus;

/**
 * Under the form: who sees a report (with sign-in at home too: it is addressed to them), and that a right address is
 * looked up on the map like any address typed on a job
 */
export const REPORT_HINT = 'La segnalazione resta su questo computer e la vede chi gestisce Job Radar, con il titolo '
  + "dell'annuncio, la sede e i km. L'indirizzo giusto, se lo scrivi, si cerca su OpenStreetMap.";

/**
 * What the person reads once the report is sent: with a right address, whether it is now the job's workplace (it
 * may not be found on the map: the report keeps it anyway)
 */
export function reportSent(address: boolean, addressError?: string): string {
  if (!address) return 'Grazie: segnalazione salvata. Chi gestisce Job Radar la trova in Stato.';
  if (addressError) return `Segnalazione salvata, ma l'indirizzo non è diventato la sede: ${addressError}`;
  return 'Grazie: segnalazione salvata, e da ora la sede è l\'indirizzo che hai scritto.';
}

/** Where the workplace came from, as Stato says it */
export const PLACE_SOURCE_LABEL: Record<PlaceSource, string> = {
  manual: 'scritta a mano',
  company: "l'azienda su OpenStreetMap",
  posting: "l'indirizzo scritto nell'annuncio",
  site: "l'indirizzo sul sito dell'azienda",
  branch: 'il punto vendita più vicino alla zona',
  place: 'il centro della zona nominata',
  town: 'solo il paese',
};

/** How the home's point was placed */
export const HOME_POINT_LABEL: Record<HomePoint | 'none', string> = {
  pinned: 'messa a mano',
  house: 'trovata col numero civico',
  street: 'trovata solo come via',
  area: 'trovata solo come zona',
  unknown: 'trovata, precisione non nota',
  none: 'senza indirizzo',
};

/** What to do about the home's point: a sentence after its label in Stato (empty: nothing to do) */
export const HOME_POINT_HINT: Record<HomePoint | 'none', string> = {
  pinned: '',
  house: '',
  street: 'Le distanze possono sbagliare di qualche centinaio di metri: si corregge nel Profilo, con «Correggi il punto di casa».',
  area: 'Le distanze possono sbagliare anche di più di un chilometro: si corregge nel Profilo, con «Correggi il punto di casa».',
  unknown: "È stata cercata prima che Job Radar ne segnasse la precisione: se le distanze sembrano sbagliate, nel Profilo c'è «Correggi il punto di casa».",
  none: '',
};

const km = (n: number) => n.toLocaleString('it-IT', { maximumFractionDigits: 1 });

/** "L'app usava: …": the workplace, the km, the minutes and the home's point, as they were when reported */
export function usedLine(r: PlaceReport): string {
  const u = r.used;
  const where = u.source
    ? `${PLACE_SOURCE_LABEL[u.source]}${u.address ? ` (${u.address})` : ''}${u.approximate && u.source !== 'place' && u.source !== 'town' ? ', senza numero civico' : ''}`
    : 'nessuna sede';
  const parts = [where];
  if (u.distanceKm !== null) parts.push(`${u.distancePrecise ? '' : 'circa '}${km(u.distanceKm)} km in linea d'aria`);
  if (u.busMinutes !== null) parts.push(`${u.busMinutes} min${u.busWalk ? ' a piedi' : ' in autobus'}`);
  if (u.homePoint) parts.push(`casa ${HOME_POINT_LABEL[u.homePoint]}`);
  if (u.lookupVersion !== null) parts.push(`ricerca sulla mappa v${u.lookupVersion}`);
  return parts.join(' · ');
}

/** "Il posto di lavoro, i km" */
export function wrongLine(w: Wrong): string {
  const parts = (Object.keys(WRONG_LABEL) as (keyof Wrong)[]).filter((k) => w[k]).map((k) => WRONG_LABEL[k]);
  return parts.map((p, i) => (i === 0 ? p : p.charAt(0).toLowerCase() + p.slice(1))).join(', ');
}

/** The used point on OpenStreetMap, to check it by eye (a workplace, never the home) */
export function usedMapUrl(r: PlaceReport): string | null {
  const { lat, lon } = r.used;
  if (lat === null || lon === null) return null;
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=18/${lat.toFixed(5)}/${lon.toFixed(5)}`;
}

/** What Stato counts, in a sentence over its table: a profile with no AI at all has no score, so its unscored postings (#230) */
export const NUMBERS_SCOPE = `Annunci valutati da ${PLACE_MIN_SCORE} in su (per un profilo senza AI, quelli senza punteggio da vedere, `
  + 'salvati o con candidatura), non nascosti né scaduti, come li mostrano le schede';

/** How long a report looked at is kept */
export const CLOSED_KEPT = `si tengono ${PLACE_REPORT_KEPT_DAYS} giorni`;

/** The rows of Stato's table, in order */
export const NUMBER_ROWS: {
  label: string; value: (n: PlaceNumbers) => number | null; of?: (n: PlaceNumbers) => number | null;
  /** A part of the row above it (indented) */
  sub?: true;
}[] = [
  { label: 'Annunci contati (non da remoto)', value: (n) => n.total },
  { label: 'Senza km sulla scheda', value: (n) => n.noDistance, of: (n) => n.total },
  { label: 'Con i km «circa»', value: (n) => n.approximate, of: (n) => n.total },
  { label: 'Sede scritta a mano', value: (n) => n.bySource.manual, of: (n) => n.total },
  { label: "Sede dell'azienda su OpenStreetMap", value: (n) => n.bySource.company, of: (n) => n.total },
  { label: "Indirizzo scritto nell'annuncio", value: (n) => n.bySource.posting, of: (n) => n.total },
  { label: "Indirizzo sul sito dell'azienda", value: (n) => n.bySource.site, of: (n) => n.total },
  { label: 'Punto vendita vicino alla zona', value: (n) => n.bySource.branch, of: (n) => n.total },
  { label: 'Centro della zona nominata', value: (n) => n.bySource.place, of: (n) => n.total },
  { label: 'Solo il paese', value: (n) => n.bySource.town, of: (n) => n.total },
  // Why only the town (#110): the employer, then the text not read yet
  { label: "agenzia, o l'azienda non è nominata", value: (n) => n.townWhy.noEmployer, of: (n) => n.bySource.town, sub: true },
  { label: "pubblicato per un'azienda che non nomina", value: (n) => n.townWhy.forClient, of: (n) => n.bySource.town, sub: true },
  { label: 'azienda non ancora cercata sulla mappa', value: (n) => n.townWhy.notChecked, of: (n) => n.bySource.town, sub: true },
  { label: 'azienda non trovata sulla mappa', value: (n) => n.townWhy.notOnMap, of: (n) => n.bySource.town, sub: true },
  { label: 'azienda trovata, ma lontana dal posto dell\'annuncio', value: (n) => n.townWhy.other, of: (n) => n.bySource.town, sub: true },
  { label: "testo non ancora letto dall'AI per l'indirizzo", value: (n) => n.townWhy.textUnread, of: (n) => n.bySource.town, sub: true },
  { label: 'Con un tempo per arrivarci atteso', value: (n) => n.bus?.expected ?? null },
  { label: 'Tempo mancante', value: (n) => n.bus?.missing ?? null, of: (n) => n.bus?.expected ?? null },
  { label: 'In autobus, più lento che a piedi', value: (n) => n.bus?.slowerThanWalking ?? null, of: (n) => n.bus?.expected ?? null },
  { label: "Oltre un'ora", value: (n) => n.bus?.overAnHour ?? null, of: (n) => n.bus?.expected ?? null },
];

/** "12 (8%)", "—" for a number that doesn't apply */
export function cell(value: number | null, of?: number | null): string {
  if (value === null) return '—';
  if (of === undefined || of === null || of === 0) return String(value);
  return `${value} (${Math.round((value / of) * 100)}%)`;
}

/** «Jooble 80, freehire 12»: the town-only postings by job source, most first */
export function townSourcesText(sources: PlaceNumbers['townWhy']['sources'], label: (id: SourceId) => string = (id) => SOURCES[id].label): string {
  return (Object.entries(sources) as [SourceId, number][])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => `${label(id)} ${count}`)
    .join(', ');
}

const pct = (value: number, of: number) => (of ? ` (${Math.round((value / of) * 100)}%)` : '');

/**
 * The numbers as plain text for the GitHub issue, in English like the issues: numbers only, the profiles by their
 * order, never their names or any place
 */
export function numbersText(list: PlaceNumbers[]): string {
  const lines = [`Distances as the cards show them: scored postings from ${PLACE_MIN_SCORE} (for a profile with no AI, the unscored `
    + 'ones to see, saved or applied), not hidden or expired, not remote'];
  list.forEach((n, i) => {
    lines.push('', `Profile ${i + 1} (home point: ${n.home}): ${n.total} postings, ${n.remote} remote left out`);
    lines.push(`- no km on the card: ${n.noDistance}${pct(n.noDistance, n.total)}`);
    lines.push(`- approximate km: ${n.approximate}${pct(n.approximate, n.total)}`);
    const s = n.bySource;
    lines.push(`- workplace: manual ${s.manual}, company ${s.company}, posting address ${s.posting}, `
      + `company website ${s.site}, branch ${s.branch}, `
      + `named place ${s.place}, town only ${s.town}`);
    const w = n.townWhy;
    lines.push(`- town only, why: no employer or an agency ${w.noEmployer}, for an unnamed client ${w.forClient}, `
      + `employer not looked up yet ${w.notChecked}, `
      + `not on the map ${w.notOnMap}, found but far ${w.other}; text not read for an address yet ${w.textUnread}; `
      + `by source: ${townSourcesText(w.sources, (id) => id) || 'none'}`);
    if (n.bus) {
      const b = n.bus;
      lines.push(`- bus: ${b.expected} expected, ${b.missing} missing${pct(b.missing, b.expected)}, `
        + `${b.slowerThanWalking} slower than walking${pct(b.slowerThanWalking, b.expected)}, ${b.overAnHour} over an hour`);
    } else {
      lines.push('- bus: not used');
    }
  });
  return lines.join('\n');
}
