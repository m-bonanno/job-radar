// The home's exact point, placed by the person: the device's position (where the browser allows it), or coordinates
// pasted from a maps app. It goes from the browser to this computer only.

import { homeMoveText } from '../../../../shared/rules.ts';

/** Above this accuracy (metres) the device's position is too rough for a home: said with the result */
export const ROUGH_FIX_M = 100;

interface LocatingWindow {
  isSecureContext?: boolean;
  navigator?: { geolocation?: unknown };
}

/** Can this page ask for the device's position? Browsers allow it only on HTTPS or on this computer (a secure context) */
export function canLocate(w: LocatingWindow = globalThis as LocatingWindow): boolean {
  return Boolean(w.isSecureContext && w.navigator?.geolocation);
}

export interface Fix {
  lat: number;
  lon: number;
  /** Metres, as the device estimates it */
  accuracy: number;
}

/** Why the device gave no position, in words for the person (GeolocationPositionError codes) */
export function locateError(code: number): string {
  if (code === 1) return 'Il permesso per la posizione è stato negato: consentilo nelle impostazioni del browser, oppure incolla le coordinate';
  if (code === 3) return 'La posizione non arriva: riprova, oppure incolla le coordinate';
  return 'Posizione non disponibile: riprova vicino a una finestra, oppure incolla le coordinate';
}

/** The device's position, once: as precise as it can, waiting up to 20 s, never an old one */
export function currentFix(geo: Pick<Geolocation, 'getCurrentPosition'>): Promise<Fix> {
  return new Promise((resolve, reject) => {
    geo.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) => reject(new Error(locateError(err.code))),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

/** What the page says once the point is saved */
export function savedText(movedMeters: number | null, accuracy?: number): string {
  return [
    'Punto di casa salvato.',
    homeMoveText(movedMeters),
    accuracy !== undefined && accuracy > ROUGH_FIX_M
      ? `Il dispositivo era preciso solo a ${Math.round(accuracy)} m: se puoi, riprova all'aperto o incolla le coordinate.`
      : null,
    'Distanze e minuti si aggiornano in pochi minuti.',
  ].filter(Boolean).join(' ');
}
