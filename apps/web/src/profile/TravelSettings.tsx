import { PROFILE_LIMITS as LIMITS, REMOTE_AREA_LABEL, TRAVEL_LABEL, TRIP_COST } from '../../../../shared/rules.ts';
import type { RemoteArea, Travel, TravelMode } from '../api.ts';

const MODES = Object.keys(TRAVEL_LABEL) as TravelMode[];

/**
 * «Come ti sposti»: the ways the person can get to work, and remote work. It decides what each posting shows (bus
 * routes, a time by car or bike) and tells the AI whether a job needing a car fits. What the trip costs (#267) makes
 * «Quanto ti resta» on the postings.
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
  // What the trip costs (#267) stays whatever the ways chosen
  const costs = { ...(travel?.busPass !== undefined && { busPass: travel.busPass }), ...(travel?.carCents !== undefined && { carCents: travel.carCents }) };
  const toggle = (m: TravelMode, on: boolean) =>
    onChange({ ...costs, modes: on ? [...modes, m] : modes.filter((x) => x !== m), ...(remoteOnly && { remoteOnly }) }, allowRemote);
  const setCost = (key: 'busPass' | 'carCents', value: number | undefined) => {
    const next: Travel = { ...costs, modes, ...(remoteOnly && { remoteOnly }) };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange(next, allowRemote);
  };
  const transit = !remoteOnly && (modes.includes('bus') || modes.includes('train'));
  const car = !remoteOnly && modes.includes('car');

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
      {(transit || car) && (
        <fieldset className="field travel">
          <legend>Quanto ti costa il viaggio</legend>
          <small className="hint">
            Ogni annuncio dice quanto ti resta dello stipendio tolto il viaggio, e quante ore ci passi. Vuoto: una cifra
            media.
          </small>
          {transit && (
            <div className="add-row">
              <input type="number" className="narrow" min={LIMITS.busPass.min} max={LIMITS.busPass.max} step={1}
                placeholder={String(TRIP_COST.busPass)} aria-label="Abbonamento del bus o del treno, euro al mese"
                value={travel?.busPass ?? ''} onChange={(e) => {
                  const v = e.target.valueAsNumber;
                  setCost('busPass', Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
                }} />
              <span className="muted">€ al mese di abbonamento del bus o del treno</span>
            </div>
          )}
          {car && (
            <div className="add-row">
              <input type="number" className="narrow" min={0} max={LIMITS.carCents.max / 100} step={0.01}
                placeholder={(TRIP_COST.carCents / 100).toFixed(2).replace('.', ',')} aria-label="Costo dell'auto, euro al chilometro"
                value={travel?.carCents !== undefined ? travel.carCents / 100 : ''} onChange={(e) => {
                  const v = e.target.valueAsNumber;
                  setCost('carCents', Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined);
                }} />
              <span className="muted">€ al km in auto, tra carburante e usura</span>
            </div>
          )}
        </fieldset>
      )}
      <fieldset className="field travel">
        <legend>Lavoro da remoto</legend>
        <label className="check">
          <input type="checkbox" checked={allowRemote || remoteOnly}
            onChange={(e) => onChange({ ...costs, modes, ...(remoteOnly && e.target.checked && { remoteOnly }) }, e.target.checked)} />
          Va bene anche lavoro da remoto
        </label>
        <label className="check">
          <input type="checkbox" checked={remoteOnly}
            onChange={(e) => onChange({ ...costs, modes, ...(e.target.checked && { remoteOnly: true }) }, e.target.checked || allowRemote)} />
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
