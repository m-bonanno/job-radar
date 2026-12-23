import { useEffect, useRef, useState } from 'react';
import { Button, Textfield } from '@viraui/react';
import type { Commute, Shift, Shifts, WeekdayPeriod } from '../api.ts';
import { Choice } from '../components/Choice.tsx';
import { Group, Row } from '../components/Section.tsx';
import { Bullets } from '../components/Steps.tsx';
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
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  // Profiles saved before the weekend hours existed: same as on weekdays
  const weekend = commute.weekend ?? { fullTime: commute.fullTime, partTime: commute.partTime };
  return (
    <Group label="Orari di lavoro per autobus e treni"
      description={'Servono a calcolare autobus e treni di ogni annuncio: aprendone uno, in «Come arrivare» li puoi anche cambiare solo per '
        + 'quello.'}>
      {!open ? (
        <>
          <Bullets items={commuteSummary(commute)} />
          <Row><Button variant="secondary" ref={toggle} onClick={() => setOpen(true)}>Cambia</Button></Row>
        </>
      ) : (
        <>
          <Choice ref={first} label="Orari degli autobus" value={commute.day} onChange={(day) => onChange({ ...commute, day })}
            options={(Object.keys(PERIOD_LABEL) as WeekdayPeriod[]).map((d) => [d, PERIOD_LABEL[d]])} />
          <Columns>
            <Group label="Lunedì–venerdì"><ShiftFields shifts={commute} onChange={(s) => onChange({ ...commute, ...s })} /></Group>
            <Group label="Sabato e domenica"><ShiftFields shifts={weekend} onChange={(s) => onChange({ ...commute, weekend: s })} /></Group>
          </Columns>
          <Row><Button variant="flat" onClick={() => setOpen(false)}>Chiudi gli orari</Button></Row>
        </>
      )}
    </Group>
  );
}

function ShiftFields(props: { shifts: Shifts; onChange: (s: Shifts) => void }) {
  const { shifts, onChange } = props;
  const row = (key: keyof Shifts, label: string) => {
    const s: Shift = shifts[key];
    const set = (patch: Partial<Shift>) => onChange({ fullTime: shifts.fullTime, partTime: shifts.partTime, [key]: { ...s, ...patch } });
    // One group per kind of job: «Entrata» and «Uscita» are said with it (#166)
    return (
      <Group label={label}>
        <Row columnGap="m">
          <Textfield type="time" label="Entrata" value={s.start} required onValueChange={(start) => set({ start })} />
          <Textfield type="time" label="Uscita" value={s.end} required onValueChange={(end) => set({ end })} />
        </Row>
      </Group>
    );
  };
  return (
    <>
      {row('fullTime', 'Lavoro a tempo pieno')}
      {row('partTime', 'Lavoro part-time')}
    </>
  );
}
