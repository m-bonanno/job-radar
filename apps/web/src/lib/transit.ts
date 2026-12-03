import { createContext } from 'react';
import type { WorkplaceSource } from '../api.ts';

/** How the workplace was found, after "Sede: ..." */
export const WORKPLACE_SOURCE: Record<WorkplaceSource, string> = {
  manual: 'scritta da te',
  company: 'trovata su OpenStreetMap',
  posting: "letta nell'annuncio",
  branch: "punto vendita più vicino alla zona dell'annuncio, su OpenStreetMap",
  area: 'centro della zona: indicativo',
};

// Kept in capitals: acronyms on the stop signs
const ACRONYMS = new Set(['MM', 'FS', 'CVA', 'E45', 'PEEP', 'XIV', 'XX', 'BV', 'IP']);

/** "V. XX SETTEMBRE" -> "V. XX Settembre", "FONTIVEGGE (PG)" -> "Fontivegge", "V.XIV SETTEMBRE MM" -> "V. XIV Settembre MM" */
export function prettyStop(name: string): string {
  return name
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
