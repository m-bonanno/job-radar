import { useState, type Ref } from 'react';
import { Button, Stack, Surface, Text } from '@viraui/react';
import { jobName, monthName, PAY_LIMITS, readMonth, type CareerJob, type Month, type PayLine, type Rise } from '../../../../shared/career.ts';
import { newId } from '../../../../shared/cv.ts';
import type { PayRow } from '../../../../shared/types.ts';
import { Choice } from '../components/Choice.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Dots } from '../components/Dots.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Item, Notice, Row, Section, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { outsideText, payParts, payText, riseText, todayText } from '../lib/career.ts';
import { PayForm } from './PayForm.tsx';
import { JobWords } from './Timeline.tsx';

/** Saves every pay as it is now; fails with the reason when it can't */
export type SavePay = (pay: PayRow[]) => Promise<void>;

const from = (row: PayRow) => `Da ${monthName(readMonth(row.from))}`;

/** «Gli stipendi»: for each job, the latest first, what it paid and since when; every figure of the charts is here in words */
export function PayList({ titleRef, jobs, pay, lines, rises, now, busy, onSave }: {
  titleRef: Ref<HTMLHeadingElement>;
  jobs: readonly CareerJob[];
  pay: readonly PayRow[];
  lines: readonly PayLine[];
  rises: ReadonlyMap<string, Rise>;
  now: Month;
  busy: boolean;
  onSave: SavePay;
}) {
  return (
    <Section title="Gli stipendi" titleRef={titleRef} level={3} hint="Restano su questo computer. Non vanno nel CV, a un'AI su internet, né su Telegram.">
      {[...jobs].reverse().map((job) => (
        <JobPay key={job.id} job={job} pay={pay} lines={lines.filter((l) => l.job.id === job.id)} rises={rises} now={now} busy={busy} onSave={onSave} />
      ))}
    </Section>
  );
}

function JobPay({ job, pay, lines, rises, now, busy, onSave }: { job: CareerJob } & Omit<Parameters<typeof PayList>[0], 'jobs' | 'titleRef'>) {
  // The form on screen: of a pay (its id), or of a new one
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const add = useReturnFocus(open !== null);
  const rows = lines.map((l) => l.row);
  const edited = rows.find((r) => r.id === open);
  const save = useAction();
  const put = (next: PayRow[]) => save.run(async () => {
    await onSave(next);
    setOpen(null);
  });
  const form = (
    <PayForm job={job} row={edited} others={rows.filter((r) => r !== edited)} now={now} busy={busy} msg={save.msg}
      onClose={() => {
        save.clear();
        setOpen(null);
      }}
      onRemove={() => setRemoving(true)} onSave={(p) => {
        const id = edited?.id ?? newId('pay', new Set(pay.map((r) => r.id)));
        void put([...pay.filter((r) => r.id !== id), { id, jobId: job.id, jobName: '', ...p }]);
      }} />
  );
  return (
    <Stack rowGap="l" render={<Surface border="all" radius="m" hPadding="m" vPadding="m" />}>
      <JobWords job={job} render={<h4 />} />
      {lines.length > 0 && (
        <Stack rowGap="l" hPadding={[0, 0]} render={<ul />}>
          {[...lines].reverse().map((l) => (
            <Stack key={l.row.id} render={<li />}>
              {l.row === edited ? form : <PayItem line={l} rise={rises.get(l.row.id)} busy={busy || open !== null} onEdit={() => setOpen(l.row.id)} />}
            </Stack>
          ))}
        </Stack>
      )}
      {open === 'new' ? form : open === null && (
        <Row>
          <Button ref={add} size="s" variant="secondary" addon={<Icon d={ICON.plus} />} disabled={busy || pay.length >= PAY_LIMITS.rows} onClick={() => setOpen('new')}>
            {lines.length ? 'Aggiungi un altro stipendio' : 'Aggiungi lo stipendio'}
          </Button>
        </Row>
      )}
      <ConfirmDialog open={removing} title="Togliere questo stipendio?" text={edited ? `${from(edited)}: ${payText(edited)}.` : ''}
        confirm="Sì, togli" cancel="Annulla" back={add} onCancel={() => setRemoving(false)} onConfirm={() => {
          setRemoving(false);
          void put(pay.filter((r) => r !== edited));
        }} />
    </Stack>
  );
}

function PayItem({ line, rise, busy, onEdit }: { line: PayLine; rise?: Rise; busy: boolean; onEdit: () => void }) {
  const { row } = line;
  const outside = outsideText(line);
  const more = [rise && riseText(rise), todayText(line)].filter(Boolean).join(' ');
  return (
    <Item vAlign="start" actions={(
      <Button size="s" variant="secondary" disabled={busy} aria-label={`Correggi lo stipendio da ${monthName(line.start)}`} onClick={onEdit}>Correggi</Button>
    )}>
      <Stack rowGap="m">
        <Dots>{[from(row), ...payParts(row)].map((part) => <Text key={part}>{part}</Text>)}</Dots>
        {more && <Text size="s" tone="muted">{more}</Text>}
        {outside && <Text size="s" color="var(--amber-text)">{outside}</Text>}
      </Stack>
    </Item>
  );
}

/** The pays whose job is no longer in the CV: which one they are of, or away with them */
export function LostPay({ jobs, pay, lost, busy, onSave }: {
  /** The CV's, those whose dates can't be read too */
  jobs: readonly { id: string; role: string; employer: string }[];
  pay: readonly PayRow[];
  lost: readonly PayRow[];
  busy: boolean;
  onSave: SavePay;
}) {
  const [removing, setRemoving] = useState(false);
  const save = useAction();
  const { jobId, jobName: was } = lost[0]!;
  return (
    <Notice tone="attention" title={lost.length === 1 ? 'Di quale lavoro è questo stipendio?' : 'Di quale lavoro sono questi stipendi?'}>
      <Words>{was ? `${lost.length === 1 ? 'Era' : 'Erano'} di «${was}», che nel CV non c'è più.` : 'Il lavoro nel CV non c\'è più.'}</Words>
      <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
        {lost.map((r) => <Stack key={r.id} render={<li />}><Text size="s">{from(r)} · {payText(r)}</Text></Stack>)}
      </Stack>
      <Row vAlign="end">
        <Choice label="Lavoro" minWidth="14rem" value="" disabled={busy}
          options={[['', 'Scegli il lavoro'], ...jobs.map((j) => [j.id, jobName(j)] as const)]}
          onChange={(id) => id && void save.run(async () => {
            const twice = lost.find((r) => pay.some((p) => p.jobId === id && p.from === r.from));
            if (twice) throw new Error(`Quel lavoro ha già uno stipendio da ${monthName(readMonth(twice.from))}: togli prima quello, o questo.`);
            await onSave(pay.map((r) => (r.jobId === jobId ? { ...r, jobId: id } : r)));
          })} />
        <Button variant="secondary" disabled={busy} onClick={() => setRemoving(true)}>Togli</Button>
      </Row>
      <StatusText msg={save.msg} />
      <ConfirmDialog open={removing} title={lost.length === 1 ? 'Togliere questo stipendio?' : 'Togliere questi stipendi?'}
        text={lost.map((r) => `${from(r)}: ${payText(r)}.`).join(' ')} confirm="Sì, togli" cancel="Annulla" onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          void save.run(() => onSave(pay.filter((r) => r.jobId !== jobId)));
        }} />
    </Notice>
  );
}
