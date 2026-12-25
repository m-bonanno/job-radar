import { haversineKm } from '../../../../shared/rules.ts';
import { loadPage } from '../net.ts';
import { normalize } from '../text.ts';
import type { Profile, RawJob } from '../types.ts';

// ClicLavoro Veneto's pages, read without the network (#117): the offers of the Veneto job centres (Centri per
// l'Impiego), from the plain HTML page the portal embeds. Which provinces a profile reaches, a listing page, and an
// offer's own page. Pure, so tests can feed them invented pages.

export const CLICLAVORO_HOST = 'https://cpi-lavoratore.cliclavoroveneto.it';

/** An offer's page, for people and for `details` */
export const offerUrl = (rif: string) => `${CLICLAVORO_HOST}/cpi/ricercaOfferte/show/${rif}`;

/**
 * The seven provinces, by the code the search takes (`prov`), each with towns spread over it: a province is
 * searched when one of its towns is within the profile's radius (plus a margin for the towns between them)
 */
export const PROVINCES: { code: number; name: string; towns: [string, number, number][] }[] = [
  { code: 23, name: 'Belluno', towns: [['Belluno', 46.14, 12.22], ['Feltre', 46.02, 11.91], ['Agordo', 46.28, 12.03], ['Pieve di Cadore', 46.43, 12.37], ['Cortina d\'Ampezzo', 46.54, 12.14]] },
  { code: 24, name: 'Padova', towns: [['Padova', 45.41, 11.88], ['Cittadella', 45.65, 11.78], ['Camposampiero', 45.57, 11.93], ['Piove di Sacco', 45.3, 12.03], ['Monselice', 45.24, 11.75], ['Este', 45.23, 11.66], ['Montagnana', 45.23, 11.47]] },
  { code: 25, name: 'Rovigo', towns: [['Rovigo', 45.07, 11.79], ['Badia Polesine', 45.1, 11.5], ['Adria', 45.05, 12.06], ['Porto Viro', 45.03, 12.22], ['Occhiobello', 44.92, 11.58]] },
  { code: 26, name: 'Treviso', towns: [['Treviso', 45.67, 12.24], ['Castelfranco Veneto', 45.67, 11.93], ['Montebelluna', 45.78, 12.05], ['Conegliano', 45.89, 12.3], ['Vittorio Veneto', 45.99, 12.3], ['Oderzo', 45.78, 12.49]] },
  { code: 27, name: 'Venezia', towns: [['Venezia', 45.44, 12.32], ['Mestre', 45.49, 12.24], ['Mirano', 45.49, 12.11], ['Chioggia', 45.22, 12.28], ['San Donà di Piave', 45.63, 12.57], ['Jesolo', 45.53, 12.64], ['Portogruaro', 45.78, 12.84]] },
  { code: 28, name: 'Verona', towns: [['Verona', 45.44, 10.99], ['Bussolengo', 45.47, 10.85], ['Villafranca di Verona', 45.35, 10.84], ['Malcesine', 45.76, 10.81], ['San Bonifacio', 45.4, 11.27], ['Legnago', 45.19, 11.31]] },
  { code: 29, name: 'Vicenza', towns: [['Vicenza', 45.55, 11.54], ['Bassano del Grappa', 45.77, 11.73], ['Thiene', 45.71, 11.48], ['Schio', 45.71, 11.36], ['Asiago', 45.88, 11.51], ['Arzignano', 45.52, 11.33], ['Lonigo', 45.39, 11.39]] },
];

/** Km added to the radius: the listed towns are a few, the province's edge is between them */
const MARGIN_KM = 10;

/**
 * The provinces to search for a profile: those with a town within its radius of home. Without the home's
 * coordinates, those whose towns its search place or accepted places name. None: the profile isn't near Veneto.
 */
export function provincesFor(profile: Pick<Profile, 'home' | 'location'>): number[] {
  const { home, location } = profile;
  if (home?.lat !== undefined && home.lon !== undefined) {
    const from = { lat: home.lat, lon: home.lon };
    return PROVINCES.filter((p) => p.towns.some(([, lat, lon]) => haversineKm(from, { lat, lon }) <= location.radiusKm + MARGIN_KM))
      .map((p) => p.code);
  }
  const places = [location.searchWhere, ...location.allowedPlaces].map(normalize).filter(Boolean);
  return PROVINCES.filter((p) => p.towns.some(([town]) => places.some((place) => ` ${place} `.includes(` ${normalize(town)} `))))
    .map((p) => p.code);
}

/** Words written in capitals («SANTO STINO DI LIVENZA») as a name: «Santo Stino di Livenza» */
const SMALL_WORDS = new Set(['di', 'del', 'della', 'dei', 'degli', 'delle', 'dello', 'da', 'dal', 'al', 'alla', 'ai', 'in', 'sul', 'sulla', 'e', 'd']);
function asName(text: string): string {
  return text.toLowerCase().replace(/\p{L}+/gu, (word, at: number) => (at > 0 && SMALL_WORDS.has(word) ? word : word[0]!.toUpperCase() + word.slice(1)));
}

/** «COMMESSI DELLE VENDITE AL MINUTO» as the offer's page writes it: «Commessi delle vendite al minuto» */
function asTitle(text: string): string {
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/** «TREVISO (TV)» → «Treviso (TV)» */
function asPlace(text: string): string | undefined {
  const m = /^(.*?)\s*\(([A-Za-z]{2})\)\s*$/.exec(clean(text));
  const place = m ? `${asName(m[1]!)} (${m[2]!.toUpperCase()})` : asName(clean(text));
  return place || undefined;
}

/** «Pubblicato il: 04/12/2026» → «2026-12-04» */
function asDay(text: string): string | undefined {
  const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(text);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}

/** A listing page: its offers, and how many it showed (12 on a full page) */
export function parseListing(html: string): { jobs: RawJob[]; shown: number } {
  const $ = loadPage(html);
  const items = $('.risultati .risultato');
  const jobs: RawJob[] = [];
  items.each((_, el) => {
    const item = $(el);
    const rif = /\/show\/(\d+)/.exec(item.find('a[href*="/show/"]').attr('href') ?? '')?.[1];
    const title = clean(item.find('.titolo').text());
    if (!rif || !title) return;
    jobs.push({
      source: 'cliclavoro',
      sourceId: rif,
      title: asTitle(title),
      location: asPlace(item.find('.area').text()),
      url: offerUrl(rif),
      postedAt: asDay(item.find('.data').text()),
    });
  });
  return { jobs, shown: items.length };
}

/** A listing page as it should look («Risultati trovati: N»), even with no offers: anything else is not the search */
export const isListing = (html: string) => /Risultati trovati/i.test(html);

/**
 * Whether an offer's page says it is still open: 'closed' when it shows «Richiesta chiusa o scaduta» (the site keeps
 * closed offers, with that notice), undefined when it isn't an offer's page (then nothing is concluded)
 */
export function offerState(html: string): 'open' | 'closed' | undefined {
  const $ = loadPage(html);
  // Searched from the whole page: .find() from many .dettaglio takes a time that grows with their square (GHSA-42h4-gpjh-8xhf)
  if ($('.dettaglio .row.border-bottom').length === 0) return undefined;
  return /chiusa|scaduta/i.test($('.dettaglio .alert').text()) ? 'closed' : 'open';
}

/** Fields of an offer's page already known from the listing, or of no use to the AI */
const KNOWN = new Set(['rif', 'codice offerta di lavoro', 'descrizione qualifica', 'sede', 'data pubblicazione']);

/**
 * An offer's page: the description first, then its other fields as «Label: value» (contract, CCNL, RAL, who
 * handles it…); undefined when the page has none (an offer no longer shown)
 */
export function parseOffer(html: string): string | undefined {
  const $ = loadPage(html);
  let description = '';
  const fields: string[] = [];
  $('.dettaglio .row.border-bottom').each((_, el) => {
    const row = $(el);
    const label = clean(row.children('label').text()).replace(/(?<![.:])[.:]+$/, '');
    const value = row.children('div').text().split('\n').map(clean).filter(Boolean).join('\n');
    if (!label || !value) return;
    if (label.toLowerCase() === 'descrizione qualifica') description = value;
    else if (!KNOWN.has(label.toLowerCase())) fields.push(`${label}: ${value.replace(/\n/g, ', ')}`);
  });
  return [description, fields.join('\n')].filter(Boolean).join('\n\n') || undefined;
}
