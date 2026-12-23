import { Fieldset, Textfield } from '@viraui/react';
import { PROFILE_LIMITS as LIMITS, REMOTE_AREA_LABEL, TRAVEL_LABEL, TRIP_COST } from '../../../../shared/rules.ts';
import type { RemoteArea, Travel, TravelMode } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { Columns } from './Columns.tsx';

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
      <Fieldset label="Con cosa puoi andare al lavoro">
        <div className="stack">
          <small className="hint">
            Scegli tutti i modi possibili. Senza auto, gli annunci che la richiedono valgono meno; con l&apos;auto vedi un
            tempo di viaggio stimato, con l&apos;autobus il percorso.
          </small>
          <div className="presets in-row">
            {MODES.map((m) => (
              <Check key={m} checked={modes.includes(m)} disabled={remoteOnly} onCheckedChange={(on) => toggle(m, on)} label={TRAVEL_LABEL[m]} />
            ))}
          </div>
          {remoteOnly && <small className="hint">Con «Solo lavoro da remoto» i mezzi non servono.</small>}
        </div>
      </Fieldset>
      <Columns>
        {(transit || car) && (
          <Fieldset label="Quanto ti costa il viaggio">
            <div className="stack">
              <small className="hint">
                Ogni annuncio dice quanto ti resta dello stipendio tolto il viaggio, e quante ore ci passi. Vuoto: una
                cifra media.
              </small>
              {transit && (
                <div className="add-row">
                  <div className="narrow">
                    <Textfield type="number" min={LIMITS.busPass.min} max={LIMITS.busPass.max} step={1} fullWidth
                      placeholder={String(TRIP_COST.busPass)} aria-label="Abbonamento del bus o del treno, euro al mese"
                      value={travel?.busPass ?? ''} onChange={(e) => {
                        const v = e.target.valueAsNumber;
                        setCost('busPass', Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
                      }} />
                  </div>
                  <span className="muted">€ al mese di abbonamento del bus o del treno</span>
                </div>
              )}
              {car && (
                <div className="add-row">
                  <div className="narrow">
                    <Textfield type="number" min={0} max={LIMITS.carCents.max / 100} step={0.01} fullWidth
                      placeholder={(TRIP_COST.carCents / 100).toFixed(2).replace('.', ',')} aria-label="Costo dell'auto, euro al chilometro"
                      value={travel?.carCents !== undefined ? travel.carCents / 100 : ''} onChange={(e) => {
                        const v = e.target.valueAsNumber;
                        setCost('carCents', Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined);
                      }} />
                  </div>
                  <span className="muted">€ al km in auto, tra carburante e usura</span>
                </div>
              )}
            </div>
          </Fieldset>
        )}
        <Fieldset label="Lavoro da remoto">
          <div className="stack">
            <Check checked={allowRemote || remoteOnly} label="Va bene anche lavoro da remoto"
              onCheckedChange={(on) => onChange({ ...costs, modes, ...(remoteOnly && on && { remoteOnly }) }, on)} />
            <Check checked={remoteOnly} label="Solo lavoro da remoto (gli annunci in sede vengono scartati)"
              onCheckedChange={(on) => onChange({ ...costs, modes, ...(on && { remoteOnly: true }) }, on || allowRemote)} />
            {(allowRemote || remoteOnly) && (
              <label className="field">
                <span>Annunci da remoto: cerca in</span>
                <select className="fit" value={remoteArea ?? 'it'} onChange={(e) => onRemoteArea(e.target.value as RemoteArea)}>
                  {(Object.keys(REMOTE_AREA_LABEL) as RemoteArea[]).map((a) => <option key={a} value={a}>{REMOTE_AREA_LABEL[a]}</option>)}
                </select>
                <small className="hint">Fuori dall&apos;Italia gli annunci sono spesso in inglese e con contratti esteri.</small>
              </label>
            )}
          </div>
        </Fieldset>
      </Columns>
    </>
  );
}
