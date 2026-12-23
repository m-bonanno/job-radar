import { Fragment, type ReactElement } from 'react';
import { Stack, Text } from '@viraui/react';
import { AxisBottom, BarRounded, scaleLinear, useParentSize } from '@viraui/charts';
import { jobLength, jobName, jobWhen, type CareerJob } from '../../../../shared/career.ts';
import { Dots } from '../components/Dots.tsx';
import { Section } from '../components/Section.tsx';
import { gapsBefore, yearTicks } from '../lib/career.ts';

const BAR = 8;

/** A job in words: what and for whom, then when, for how long and where */
export function JobWords({ job, render }: { job: CareerJob; render?: ReactElement }) {
  return (
    <Stack rowGap="m">
      <Text weight="semibold" render={render}>{jobName(job)}</Text>
      <Dots>{[jobWhen(job), jobLength(job), job.place].filter(Boolean).map((part) => <Text key={part} size="s" tone="muted">{part}</Text>)}</Dots>
    </Stack>
  );
}

/** «I tuoi lavori»: each with its bar on a line of years they all share, so that two at the same time are seen side by side */
export function Timeline({ jobs }: { jobs: readonly CareerJob[] }) {
  const { parentRef, width } = useParentSize({ debounceTime: 0 });
  const [start, end] = [Math.min(...jobs.map((j) => j.start)), Math.max(...jobs.map((j) => j.end))];
  const x = scaleLinear<number>({ domain: [start, end], range: [0, width] });
  const gaps = gapsBefore(jobs);
  return (
    <Section title="I tuoi lavori" level={3}>
      <Stack rowGap="m" ref={parentRef}>
        <Stack rowGap="l" hPadding={[0, 0]} render={<ol />}>
          {[...jobs].reverse().map((j) => (
            <Fragment key={j.id}>
              <Stack rowGap="m" render={<li />}>
                <JobWords job={j} />
                <svg width={width} height={BAR} aria-hidden="true">
                  <BarRounded x={x(j.start)} y={0} width={Math.max(BAR, x(j.end) - x(j.start))} height={BAR} radius={BAR / 2} all fill="var(--accent)" />
                </svg>
              </Stack>
              {gaps.has(j.id) && <Stack render={<li />}><Text size="s" tone="muted">{gaps.get(j.id)}</Text></Stack>}
            </Fragment>
          ))}
        </Stack>
        <svg width={width} height={24} aria-hidden="true">
          <AxisBottom scale={x} hideTicks tickValues={yearTicks(x, start, end, width)} tickFormat={(v) => String(Number(v) / 12)} />
        </svg>
      </Stack>
    </Section>
  );
}
