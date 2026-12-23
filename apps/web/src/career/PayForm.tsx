import { useEffect, useRef, useState } from 'react';
import { Button, Stack, Textfield } from '@viraui/react';
import { MONTHS } from '../../../../shared/cloudAi.ts';
import { PAY_LIMITS, type CareerJob, type Month } from '../../../../shared/career.ts';
import { grossFromNet, TAX_YEAR } from '../../../../shared/pay.ts';
import type { PayRow } from '../../../../shared/types.ts';
import { Choice } from '../components/Choice.tsx';
import { Row, Unit } from '../components/Section.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { StatusText } from '../components/Status.tsx';
import type { ActionMessage } from '../hooks/useAction.ts';
import { capitalize } from '../lib/format.ts';
import { draftOf, money, newPay, readAmount, readPay, type PayDraft, type PayProblems } from '../lib/career.ts';
import { useDirty } from '../lib/dirty.ts';
import { Columns } from '../profile/Columns.tsx';

const [LEAST, MOST] = PAY_LIMITS.payments;
const PAYMENTS = Array.from({ length: MOST - LEAST + 1 }, (_, i) => [LEAST + i, `${LEAST + i} mensilità`] as const);

/** A pay of a job, new or to correct (`row`), in the place of what opened it */
export function PayForm({ job, row, others, now, busy, msg, onSave, onRemove, onClose }: {
  job: CareerJob;
  row?: PayRow;
  /** The job's other pays: one a month */
  others: readonly PayRow[];
  now: Month;
  busy: boolean;
  /** Why it couldn't be saved */
  msg?: ActionMessage;
  onSave: (pay: Pick<PayRow, 'from' | 'gross' | 'net' | 'hours'>) => void;
  /** «Togli», for one that is there already */
  onRemove: () => void;
  onClose: () => void;
}) {
  const [first] = useState<PayDraft>(() => (row ? draftOf(row) : newPay(job, others.length, now)));
  const [draft, setDraft] = useState(first);
  // Said once «Salva» was pressed, then as it is corrected: also of a field nobody wrote in (`dirty`)
  const [tried, setTried] = useState(false);
  const month = useRef<HTMLButtonElement>(null);
  useEffect(() => month.current?.focus(), []);
  useDirty(`pay:${row?.id ?? job.id}`, (Object.keys(first) as (keyof PayDraft)[]).some((k) => draft[k] !== first[k]));

  const set = (change: Partial<PayDraft>) => setDraft({ ...draft, ...change });
  const read = readPay(draft, others, now);
  const wrong: PayProblems = tried && 'problems' in read ? read.problems : {};
  const net = draft.kind === 'net';
  const monthly = net ? readAmount(draft.amount) : null;
  const gross = monthly !== null && monthly >= PAY_LIMITS.net[0] && monthly <= PAY_LIMITS.net[1] ? grossFromNet(monthly * draft.payments) : null;
  return (
    <Stack rowGap="m" render={(
      <form noValidate autoComplete="off" aria-label={row ? 'Correggi lo stipendio' : 'Nuovo stipendio'} onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!('problems' in read)) onSave(read);
        else (e.currentTarget.elements.namedItem(Object.keys(read.problems)[0]!) as HTMLElement).focus();
      }} />
    )}>
      <Columns colMinWidth="8rem" columnGap="m" rowGap="m">
        <Choice ref={month} label="Da quando" value={draft.month} onChange={(m) => set({ month: m })} options={MONTHS.map((name, i) => [i + 1, capitalize(name)])} />
        <Textfield name="year" label="Anno" inputMode="numeric" value={draft.year} maxLength={4} onValueChange={(year) => set({ year })} invalid={Boolean(wrong.year)}
          dirty={tried} error={wrong.year} fullWidth />
      </Columns>
      <Segmented label="Che cifra è" value={draft.kind} onChange={(kind) => set({ kind })}
        options={[{ id: 'gross', label: "Lordo all'anno (RAL)" }, { id: 'net', label: 'Netto al mese' }]} />
      <Columns colMinWidth="8rem" columnGap="m" rowGap="m">
        <Textfield name="amount" label={net ? 'Netto al mese' : "Lordo all'anno"} inputMode="decimal" value={draft.amount} placeholder={net ? 'es. 1.450' : 'es. 22.000'}
          endAddon={<Unit>€</Unit>} onValueChange={(amount) => set({ amount })} invalid={Boolean(wrong.amount)} dirty={tried} error={wrong.amount} fullWidth
          description={gross === null ? undefined : `Circa ${money(gross)} lordi l'anno, stima con le regole fiscali ${TAX_YEAR}.`} />
        {net && <Choice label="Quante volte l'anno" value={draft.payments} onChange={(payments) => set({ payments })} options={PAYMENTS} />}
        <Textfield name="hours" label="Ore a settimana" inputMode="decimal" value={draft.hours} endAddon={<Unit>ore</Unit>} onValueChange={(hours) => set({ hours })}
          invalid={Boolean(wrong.hours)} dirty={tried} error={wrong.hours} fullWidth />
      </Columns>
      <Row>
        <Button type="submit" variant="primary" disabled={busy}>Salva lo stipendio</Button>
        <Button type="button" variant="flat" onClick={onClose}>Annulla</Button>
        {row && <Button type="button" variant="flat" disabled={busy} onClick={onRemove}>Togli</Button>}
      </Row>
      <StatusText msg={msg} />
    </Stack>
  );
}
