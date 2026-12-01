import { TRAVEL_LABEL } from '../../../../shared/rules.ts';
import type { Travel, TravelMode } from '../api.ts';

const MODES = Object.keys(TRAVEL_LABEL) as TravelMode[];

/**
 * "Come ti sposti?": the ways the candidate can get to work, and remote work. It decides what each
 * posting shows (bus routes, a time by car or bike) and tells the AI whether a job needing a car fits.
 */
export function TravelSettings(props: { travel: Travel | undefined; allowRemote: boolean; onChange: (t: Travel, allowRemote: boolean) => void }) {
  const { travel, allowRemote, onChange } = props;
  const modes = travel?.modes ?? [];
  const remoteOnly = travel?.remoteOnly ?? false;
  const toggle = (m: TravelMode, on: boolean) =>
    onChange({ modes: on ? [...modes, m] : modes.filter((x) => x !== m), ...(remoteOnly && { remoteOnly }) }, allowRemote);

  return (
    <fieldset className="field travel">
      <legend>Come ti sposti per andare al lavoro?</legend>
      <small className="hint">
        Scegli tutti i modi possibili. Senza auto, gli annunci che la richiedono valgono meno; con l'auto vedi un tempo
        di viaggio stimato, con l'autobus il percorso.
      </small>
      <div className="travel-modes">
        {MODES.map((m) => (
          <label key={m} className="check">
            <input type="checkbox" checked={modes.includes(m)} disabled={remoteOnly} onChange={(e) => toggle(m, e.target.checked)} />
            {TRAVEL_LABEL[m]}
          </label>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={allowRemote || remoteOnly}
          onChange={(e) => onChange({ modes, ...(remoteOnly && e.target.checked && { remoteOnly }) }, e.target.checked)} />
        Va bene anche lavoro da remoto
      </label>
      <label className="check">
        <input type="checkbox" checked={remoteOnly}
          onChange={(e) => onChange({ modes, ...(e.target.checked && { remoteOnly: true }) }, e.target.checked || allowRemote)} />
        Solo lavoro da remoto (gli annunci in sede vengono scartati)
      </label>
    </fieldset>
  );
}
