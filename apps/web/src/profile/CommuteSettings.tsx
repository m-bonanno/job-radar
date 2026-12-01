import { TRANSIT_DAY_LABEL } from '../../../../shared/rules.ts';
import type { Commute, Shift, TransitDay } from '../api.ts';

/** Usual working day and hours (full time and part time) for the bus itineraries */
export function CommuteSettings(props: { commute: Commute; onChange: (c: Commute) => void }) {
  const { commute, onChange } = props;
  const shift = (key: 'fullTime' | 'partTime', label: string) => {
    const s: Shift = commute[key];
    const set = (patch: Partial<Shift>) => onChange({ ...commute, [key]: { ...s, ...patch } });
    return (
      <div className="field">
        <span>{label}</span>
        <div className="add-row">
          <label className="time-field">Entrata <input type="time" value={s.start} required onChange={(e) => set({ start: e.target.value })} /></label>
          <label className="time-field">Uscita <input type="time" value={s.end} required onChange={(e) => set({ end: e.target.value })} /></label>
        </div>
      </div>
    );
  };
  return (
    <div className="stack">
      <label className="field">
        <span>Giorno di solito</span>
        <select value={commute.day} className="fit" onChange={(e) => onChange({ ...commute, day: e.target.value as TransitDay })}>
          {(Object.keys(TRANSIT_DAY_LABEL) as TransitDay[]).map((d) => <option key={d} value={d}>{TRANSIT_DAY_LABEL[d]}</option>)}
        </select>
      </label>
      {shift('fullTime', 'Lavoro a tempo pieno')}
      {shift('partTime', 'Lavoro part-time')}
    </div>
  );
}
