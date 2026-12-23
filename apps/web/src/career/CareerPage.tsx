import { useEffect, useState, type ReactNode } from 'react';
import { Button, Grid, Stack, Text, Title } from '@viraui/react';
import {
  groupOf, jobName, monthName, monthsText, payLines, payNow, readJobs, readMonth, rises, summary, thisMonth, type CareerSummary, type UnreadJob,
} from '../../../../shared/career.ts';
import type { ApiReply } from '../../../../shared/api.ts';
import type { PayRow } from '../../../../shared/types.ts';
import { api } from '../api.ts';
import { PageLink } from '../components/PageLink.tsx';
import { Blank, Hint, Row, Section, Words } from '../components/Section.tsx';
import { Loading, StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { growthWhen, payText, percent } from '../lib/career.ts';
import { TAB_LABEL } from '../lib/nav.ts';
import type { Go } from '../lib/sections.ts';
import { Columns } from '../profile/Columns.tsx';
import { Average } from './Average.tsx';
import { PayChart, PricesSource } from './PayChart.tsx';
import { LostPay, PayList, type SavePay } from './PayList.tsx';
import { Timeline } from './Timeline.tsx';

type Shown = ApiReply<'GET /api/profiles/:id/career'>;

/** «La mia carriera» (#338): the jobs of «Il tuo CV» over time, the pay written for each and how it grew */
export function CareerPage({ profileId, go }: { profileId: string; go: Go }) {
  const [shown, setShown] = useState<Shown>();
  const load = useAction();
  const ask = () => load.run(async () => setShown(await api.career(profileId)));
  // Each time the page opens: the CV may have changed
  useEffect(() => void ask(), []);
  return (
    <Stack rowGap="l" vPadding={['l', 0]}>
      <Title size="4" render={<h2 />}>{TAB_LABEL.career}</Title>
      {shown ? <Career shown={shown} go={go} tell={async () => (await api.tellCareer(profileId)).text}
          onChange={async (career) => setShown({ ...shown, ...(await api.saveCareer(profileId, career)) })} />
        : <Loading error={load.msg?.text} onRetry={() => void ask()} />}
    </Stack>
  );
}

/** The page once its data is there. `tell` asks the AI at home for its words; `onChange` saves the pay, the kind of work and the age as given */
export function Career({ shown: { career, jobs: experiences, localAi }, go, tell, onChange, now = thisMonth() }: {
  shown: Shown;
  go: Go;
  tell: () => Promise<string>;
  onChange: (career: Shown['career']) => Promise<void>;
  now?: number;
}) {
  const [busy, setBusy] = useState(false);
  const lost = new Set(career.pay.map((r) => r.jobId).filter((id) => !experiences.some((e) => e.id === id)));
  const list = useReturnFocus<HTMLHeadingElement>(lost.size > 0);
  if (!experiences.length && !career.pay.length) {
    return (
      <Blank>
        <Words align="center">
          Qui vedi i lavori che hai fatto e come è cresciuto lo stipendio. Si parte da «Il tuo CV»: si compila da solo dal PDF.
        </Words>
        <Button variant="primary" onClick={() => go('profile', 'il-tuo-cv')}>Vai a «Il tuo CV»</Button>
      </Blank>
    );
  }
  const { jobs, unread } = readJobs(experiences, now);
  const lines = payLines(jobs, career.pay);
  const sums = summary(jobs, unread, lines, now);
  const today = payNow(jobs, unread, lines, now);
  // One at a time: what is saved is the whole of it, as it was when asked
  const put = async (change: Partial<Shown['career']>) => {
    setBusy(true);
    try {
      await onChange({ ...career, ...change });
    } finally {
      setBusy(false);
    }
  };
  const savePay: SavePay = (pay) => put({ pay });
  return (
    <Stack rowGap="m">
      {/* By place: once one is answered the next takes it, and the keyboard is still there */}
      {[...lost].map((id, i) => (
        <LostPay key={i} jobs={experiences} pay={career.pay} lost={career.pay.filter((r) => r.jobId === id)} busy={busy} onSave={savePay} />
      ))}
      {jobs.length > 0 && (
        <Summary {...sums}>
          {/* Written anew after each save: what it said was of the pay before */}
          {localAi && sums.growth && <Told key={career.updatedAt} tell={tell} />}
        </Summary>
      )}
      <Columns colMinWidth="26rem" columnGap="m" rowGap="m">
        <Stack rowGap="m">
          {lines.length > 1 && <PayChart lines={lines} growth={sums.growth} now={now} />}
          {jobs.length > 0 && <Timeline jobs={jobs} />}
          {lines.length > 0 && (
            <Average now={today} group={career.group} proposed={groupOf((today?.line.job ?? jobs.at(-1)!).role)} age={career.age} busy={busy}
              onChange={put} />
          )}
        </Stack>
        <Stack rowGap="m">
          {jobs.length > 0 && <PayList titleRef={list} jobs={jobs} pay={career.pay} lines={lines} rises={rises(jobs, lines)} now={now} busy={busy} onSave={savePay} />}
          {lines.length === 1 && <PricesSource />}
          {unread.length > 0 && <Unread jobs={unread} pay={career.pay} go={go} />}
        </Stack>
      </Columns>
    </Stack>
  );
}

/** Up to four figures; one that can't be worked out isn't there */
function Summary({ months, about, companies, growth, children }: CareerSummary & { children?: ReactNode }) {
  const notes = growth ? [growth.scaled && 'riportata a 40 ore', growth.estimated && 'stima'].filter(Boolean) : [];
  const grew = (label: string, r: { total: number; yearly: number }) =>
    ({ label, value: percent(r.total), note: [`${percent(r.yearly)} l'anno`, ...notes].join(', ') });
  const figures = [
    { label: 'Anni di lavoro', value: `${about ? 'circa ' : ''}${monthsText(months)}`, note: '' },
    ...(companies ? [{ label: companies === 1 ? 'Azienda' : 'Aziende', value: String(companies), note: '' }] : []),
    ...(growth ? [grew('Crescita dello stipendio', growth)] : []),
    ...(growth?.real ? [grew('Crescita oltre i prezzi', growth.real)] : []),
  ];
  return (
    <Section level={3}>
      <Grid filling="fit" colMinWidth="11rem" columnGap="l" rowGap="l" render={<dl />}>
        {figures.map((f) => (
          <Stack key={f.label} rowGap="m">
            <Text size="s" tone="muted" render={<dt />}>{f.label}</Text>
            <Text size="2xl" weight="semibold" render={<dd />}>{f.value}</Text>
            {f.note && <Text size="s" tone="muted" render={<dd />}>{f.note}</Text>}
          </Stack>
        ))}
      </Grid>
      {growth && <Hint>La crescita va {growthWhen(growth)}.</Hint>}
      {children}
    </Section>
  );
}

/** «Fatti raccontare la crescita dall'AI»: its sentences stay until the page closes, saved nowhere */
function Told({ tell }: { tell: () => Promise<string> }) {
  const [text, setText] = useState('');
  const ask = useAction();
  return (
    <>
      <Stack rowGap="m" role="status">
        {text && <Words>{text}</Words>}
        {text && <Hint>Scritto dall'AI di questo computer. Può sbagliare.</Hint>}
      </Stack>
      <Row>
        <Button size="s" variant="secondary" loading={ask.busy} onClick={() => void ask.run(async () => setText(await tell()))}>
          Fatti raccontare la crescita dall'AI
        </Button>
        <StatusText msg={ask.msg} />
      </Row>
    </>
  );
}

/** The jobs whose dates can't be read: what to correct, and the pay they keep meanwhile */
function Unread({ jobs, pay, go }: { jobs: readonly UnreadJob[]; pay: readonly PayRow[]; go: Go }) {
  return (
    <Section title="Da correggere nel CV" level={3} hint={(
      <>Questi lavori non entrano nei conti finché le date non si leggono. Correggile in <PageLink tab="profile" section="il-tuo-cv" go={go}>Il tuo CV</PageLink>.</>
    )}>
      <Stack rowGap="l" hPadding={[0, 0]} render={<ul />}>
        {jobs.map((j) => (
          <Stack key={j.id} rowGap="m" render={<li />}>
            <Text weight="semibold">{jobName(j) || 'Lavoro senza nome'}</Text>
            <Text size="s">{j.why}</Text>
            {pay.filter((r) => r.jobId === j.id).map((r) => <Text key={r.id} size="s" tone="muted">Da {monthName(readMonth(r.from))} · {payText(r)}</Text>)}
          </Stack>
        ))}
      </Stack>
    </Section>
  );
}
