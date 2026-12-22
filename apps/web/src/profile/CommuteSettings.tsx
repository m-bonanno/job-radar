import { useEffect, useRef, useState } from 'react';
import { Button, Fieldset, Textfield } from '@viraui/react';
import type { Commute, Shift, Shifts, WeekdayPeriod } from '../api.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { commuteSummary, PERIOD_LABEL } from '../lib/profileForm.ts';
import { Columns } from './Columns.tsx';

/**
 * Usual working hours, Monday-Friday and Saturday-Sunday (full time and part time), for the bus itineraries: a short
 * summary, and the eight time fields only after «Cambia» (most people never change the defaults)
 */
export function CommuteSettings(props: { commute: Commute; onChange: (c: Commute) => void }) {
  const { commute, onChange } = props;
  const [open, setOpen] = useState(false);
  // «Cambia» gives way to the fields (the focus to the first), «Chiudi gli orari» back to it
  const toggle = useReturnFocus(open);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  // Profiles saved before the weekend hours existed: same as on weekdays
  const weekend = commute.weekend ?? { fullTime: commute.fullTime, partTime: commute.partTime };
  return (
    <div className="field commute-hours">
      <span>Orari di lavoro per autobus e treni</span>
      <small className="hint">
        Servono a calcolare autobus e treni di ogni annuncio (in Dettagli, «Come arrivare»), dove puoi anche cambiarli
        annuncio per annuncio.
      </small>
      {!open ? (
        <>
          <ul className="commute-summary">{commuteSummary(commute).map((line) => <li key={line}>{line}</li>)}</ul>
          <div><Button variant="secondary" ref={toggle} onClick={() => setOpen(true)}>Cambia</Button></div>
        </>
      ) : (
        <div className="stack">
          <label className="field">
            <span>Orari degli autobus</span>
            <select ref={first} value={commute.day} className="fit" onChange={(e) => onChange({ ...commute, day: e.target.value as WeekdayPeriod })}>
              {(Object.keys(PERIOD_LABEL) as WeekdayPeriod[]).map((d) => <option key={d} value={d}>{PERIOD_LABEL[d]}</option>)}
            </select>
          </label>
          <Columns>
            <div className="stack">
              <h3>Lunedì–venerdì</h3>
              <ShiftFields shifts={commute} onChange={(s) => onChange({ ...commute, ...s })} />
            </div>
            <div className="stack">
              <h3>Sabato e domenica</h3>
              <ShiftFields shifts={weekend} onChange={(s) => onChange({ ...commute, weekend: s })} />
            </div>
          </Columns>
          <div><Button variant="flat" onClick={() => setOpen(false)}>Chiudi gli orari</Button></div>
        </div>
      )}
    </div>
  );
}

function ShiftFields(props: { shifts: Shifts; onChange: (s: Shifts) => void }) {
  const { shifts, onChange } = props;
  const row = (key: keyof Shifts, label: string) => {
    const s: Shift = shifts[key];
    const set = (patch: Partial<Shift>) => onChange({ fullTime: shifts.fullTime, partTime: shifts.partTime, [key]: { ...s, ...patch } });
    // One group per kind of job: «Entrata» and «Uscita» are said with it (#166)
    return (
      <Fieldset label={label}>
        <div className="add-row">
          <label className="time-field">Entrata <Textfield type="time" value={s.start} required onValueChange={(start) => set({ start })} /></label>
          <label className="time-field">Uscita <Textfield type="time" value={s.end} required onValueChange={(end) => set({ end })} /></label>
        </div>
      </Fieldset>
    );
  };
  return (
    <>
      {row('fullTime', 'Lavoro a tempo pieno')}
      {row('partTime', 'Lavoro part-time')}
    </>
  );
}
