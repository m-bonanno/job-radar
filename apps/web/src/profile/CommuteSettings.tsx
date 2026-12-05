import type { Commute, Shift, Shifts, WeekdayPeriod } from '../api.ts';

const PERIOD_LABEL: Record<WeekdayPeriod, string> = {
  'weekday-school': 'Scuole aperte',
  'weekday-holiday': 'Scuole chiuse (estate e vacanze)',
};

/** Usual working hours, Monday-Friday and Saturday-Sunday (full time and part time), for the bus itineraries */
export function CommuteSettings(props: { commute: Commute; onChange: (c: Commute) => void }) {
  const { commute, onChange } = props;
  // Profiles saved before the weekend hours existed: same as on weekdays
  const weekend = commute.weekend ?? { fullTime: commute.fullTime, partTime: commute.partTime };
  return (
    <div className="stack">
      <h3>Lunedì–venerdì</h3>
      <label className="field">
        <span>Orario degli autobus da usare</span>
        <select value={commute.day} className="fit" onChange={(e) => onChange({ ...commute, day: e.target.value as WeekdayPeriod })}>
          {(Object.keys(PERIOD_LABEL) as WeekdayPeriod[]).map((d) => <option key={d} value={d}>{PERIOD_LABEL[d]}</option>)}
        </select>
      </label>
      <ShiftFields shifts={commute} onChange={(s) => onChange({ ...commute, ...s })} />

      <h3>Sabato e domenica</h3>
      <ShiftFields shifts={weekend} onChange={(s) => onChange({ ...commute, weekend: s })} />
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
      <fieldset className="field">
        <legend>{label}</legend>
        <div className="add-row">
          <label className="time-field">Entrata <input type="time" value={s.start} required onChange={(e) => set({ start: e.target.value })} /></label>
          <label className="time-field">Uscita <input type="time" value={s.end} required onChange={(e) => set({ end: e.target.value })} /></label>
        </div>
      </fieldset>
    );
  };
  return (
    <>
      {row('fullTime', 'Lavoro a tempo pieno')}
      {row('partTime', 'Lavoro part-time')}
    </>
  );
}
