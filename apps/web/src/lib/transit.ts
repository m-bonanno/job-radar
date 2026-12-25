import { createContext } from 'react';
import type { TransitMode, WorkplaceSource } from '../api.ts';

/** How the workplace was found, after "Sede: ..." */
export const WORKPLACE_SOURCE: Record<WorkplaceSource, string> = {
  manual: 'scritta da te',
  company: 'trovata su OpenStreetMap',
  posting: "letta nell'annuncio",
  site: "letta sul sito dell'azienda",
  branch: "punto vendita più vicino alla zona dell'annuncio, su OpenStreetMap",
  area: 'centro della zona: indicativo',
};

/** What each vehicle is called: on its badge («Treno R4»), when changing, and for the next one */
const VEHICLE: Record<TransitMode, { name: string; the: string; next: string }> = {
  bus: { name: 'autobus', the: "l'autobus", next: 'Il prossimo autobus' },
  train: { name: 'treno', the: 'il treno', next: 'Il prossimo treno' },
  tram: { name: 'tram', the: 'il tram', next: 'Il prossimo tram' },
  metro: { name: 'metropolitana', the: 'la metropolitana', next: 'La prossima metropolitana' },
  funicular: { name: 'funicolare', the: 'la funicolare', next: 'La prossima funicolare' },
  cable: { name: 'funivia', the: 'la funivia', next: 'La prossima funivia' },
  ferry: { name: 'traghetto', the: 'il traghetto', next: 'Il prossimo traghetto' },
};

/** «Linea 7» for a bus (as the PDF timetables say), «Treno R4», «Metropolitana M1» for the others */
export const lineBadge = (mode: TransitMode, line: string): string =>
  mode === 'bus' ? `Linea ${line}` : `${VEHICLE[mode].name[0]!.toUpperCase()}${VEHICLE[mode].name.slice(1)} ${line}`;

/** «Cambia autobus», «Cambia treno»; from one vehicle to another, the one to take: «Cambia: prendi il treno» */
export const changeText = (from: TransitMode, to: TransitMode): string =>
  from === to ? `Cambia ${VEHICLE[to].name}` : `Cambia: prendi ${VEHICLE[to].the}`;

/** «Il prossimo treno», «La prossima metropolitana» */
export const nextVehicle = (mode: TransitMode): string => VEHICLE[mode].next;

/** Trains, trams, metros and funiculars run on rails: their icon is a train */
export const onRails = (mode: TransitMode): boolean => mode === 'train' || mode === 'tram' || mode === 'metro' || mode === 'funicular';

// Kept in capitals: acronyms on the stop signs
const ACRONYMS = new Set(['MM', 'FS', 'CVA', 'E45', 'PEEP', 'XIV', 'XX', 'BV', 'IP']);

/**
 * "V. XX SETTEMBRE" -> "V. XX Settembre", "FONTIVEGGE (PG)" -> "Fontivegge", "V.XIV SETTEMBRE MM" -> "V. XIV Settembre MM";
 * without the id after a tab, which tells apart two stops of one name
 */
export function prettyStop(name: string): string {
  return name.split('\t')[0]!
    .replace(/\s*\(PG\)\s*$/, '')
    .replace(/_/g, ' ')
    .replace(/`/g, "'")
    .replace(/\.(?=[A-Z])/g, '. ')
    .split(' ')
    .map((w) => (ACRONYMS.has(w.replace(/\.$/, '')) ? w : w.toLowerCase().replace(/(^|['.-])(\p{L})/gu, (_, p: string, c: string) => p + c.toUpperCase())))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "09:00" -> "9:00" */
export const hhmm = (t: string) => t.replace(/^0(\d)/, '$1');

/** Bus timetables imported on the server: "Come arrivare" and the bus times are shown only then */
export const TransitContext = createContext(false);
