import { REMOTE_AREA_LABEL, TRAVEL_LABEL } from '../../../../shared/rules.ts';
import type { RemoteArea, Travel, TravelMode } from '../api.ts';

const MODES = Object.keys(TRAVEL_LABEL) as TravelMode[];

/**
 * «Come ti sposti»: the ways the person can get to work, and remote work. It decides what each posting shows (bus
 * routes, a time by car or bike) and tells the AI whether a job needing a car fits.
 */
export function TravelSettings(props: {
  travel: Travel | undefined;
  allowRemote: boolean;
  remoteArea: RemoteArea | undefined;
  onChange: (t: Travel, allowRemote: boolean) => void;
  onRemoteArea: (a: RemoteArea) => void;
}) {
  const { travel, allowRemote, remoteArea, onChange, onRemoteArea } = props;
  const modes = travel?.modes ?? [];
  const remoteOnly = travel?.remoteOnly ?? false;
  const toggle = (m: TravelMode, on: boolean) =>
    onChange({ modes: on ? [...modes, m] : modes.filter((x) => x !== m), ...(remoteOnly && { remoteOnly }) }, allowRemote);

  return (
    <>
      <fieldset className="field travel">
        <legend>Con cosa puoi andare al lavoro</legend>
        <small className="hint">
          Scegli tutti i modi possibili. Senza auto, gli annunci che la richiedono valgono meno; con l&apos;auto vedi un
          tempo di viaggio stimato, con l&apos;autobus il percorso.
        </small>
        <div className="travel-modes">
          {MODES.map((m) => (
            <label key={m} className="check">
              <input type="checkbox" checked={modes.includes(m)} disabled={remoteOnly} onChange={(e) => toggle(m, e.target.checked)} />
              {TRAVEL_LABEL[m]}
            </label>
          ))}
        </div>
        {remoteOnly && <small className="hint">Con «Solo lavoro da remoto» i mezzi non servono.</small>}
      </fieldset>
      <fieldset className="field travel">
        <legend>Lavoro da remoto</legend>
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
        {(allowRemote || remoteOnly) && (
          <label className="field remote-area">
            <span>Annunci da remoto: cerca in</span>
            <select className="fit" value={remoteArea ?? 'it'} onChange={(e) => onRemoteArea(e.target.value as RemoteArea)}>
              {(Object.keys(REMOTE_AREA_LABEL) as RemoteArea[]).map((a) => <option key={a} value={a}>{REMOTE_AREA_LABEL[a]}</option>)}
            </select>
            <small className="hint">Fuori dall&apos;Italia gli annunci sono spesso in inglese e con contratti esteri.</small>
          </label>
        )}
      </fieldset>
    </>
  );
}
