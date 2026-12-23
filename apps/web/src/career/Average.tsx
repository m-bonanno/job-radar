import { Stack, Text } from '@viraui/react';
import { BarRounded, scaleLinear, useParentSize } from '@viraui/charts';
import { AVERAGES_YEAR } from '../../../../shared/averages.ts';
import {
  AGE_BANDS, atTodaysPrices, average, FULL_TIME, LAST_PRICES, monthName, OCCUPATION_GROUPS, type PayNow,
} from '../../../../shared/career.ts';
import type { AgeBand, OccupationGroup } from '../../../../shared/types.ts';
import { Choice } from '../components/Choice.tsx';
import { Hint, Row, Section, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { money, round } from '../lib/career.ts';

const BAR = 16;

/** «Rispetto alla media italiana»: today's pay on a full week beside the average of its kind of work, from the same zero */
export function Average({ now, group, proposed, age, busy, onChange }: {
  now: PayNow | null;
  group: OccupationGroup | null;
  /** What the role's words say, until another is chosen */
  proposed: OccupationGroup | null;
  age: AgeBand | null;
  busy: boolean;
  onChange: (choice: { group?: OccupationGroup | null; age?: AgeBand | null }) => Promise<void>;
}) {
  const save = useAction();
  const { parentRef, width } = useParentSize({ debounceTime: 0 });
  const shown = group ?? proposed;
  const all = shown && average(shown, null, AVERAGES_YEAR);
  const aged = shown && age && average(shown, age, AVERAGES_YEAR);
  const bars = [
    ...(now ? [ownBar(now)] : []),
    ...(all ? [{ name: `Media: ${OCCUPATION_GROUPS[shown]}`, value: round(all.today), estimated: true, own: false }] : []),
    ...(aged ? [{ name: `Media: ${OCCUPATION_GROUPS[shown]}, ${AGE_BANDS[age].toLowerCase()}`, value: round(aged.today), estimated: true, own: false }] : []),
  ];
  const x = scaleLinear<number>({ domain: [0, Math.max(1, ...bars.map((b) => b.value))], range: [0, width] });
  return (
    <Section title="Rispetto alla media italiana" level={3}>
      <Row vAlign="start" columnGap="m" rowGap="m">
        <Choice<OccupationGroup | ''> label="Che tipo di lavoro è" minWidth="14rem" value={shown ?? ''} disabled={busy} onChange={(g) => void save.run(() => onChange({ group: g || null }))}
          options={[...(proposed ? [] : [['', 'Scegli il tipo di lavoro'] as const]), ...Object.entries(OCCUPATION_GROUPS) as [OccupationGroup, string][]]} />
        <Choice<AgeBand | ''> label="Età" minWidth="12rem" value={age ?? ''} disabled={busy} onChange={(a) => void save.run(() => onChange({ age: a || null }))}
          options={[['', 'Tutte le età'], ...Object.entries(AGE_BANDS) as [AgeBand, string][]]} />
      </Row>
      <StatusText msg={save.msg} />
      <Stack rowGap="l" ref={parentRef}>
        {bars.map((b) => (
          <Stack key={b.name} rowGap="m">
            <Row hAlign="space-between">
              <Text size="s">{b.name}</Text>
              <Text size="s" weight="semibold">{money(b.value)}{b.estimated && <Text tone="muted" weight="regular"> (stima)</Text>}</Text>
            </Row>
            <svg width={width} height={BAR} aria-hidden="true">
              <BarRounded x={0} y={0} width={x(b.value)} height={BAR} radius={BAR / 2} all fill={b.own ? 'var(--accent)' : 'var(--border-strong)'} />
            </svg>
          </Stack>
        ))}
      </Stack>
      {!now && <Words>Scrivi quanto prendi ora, o quanto prendevi nell&apos;ultimo lavoro, e lo vedi accanto alla media.</Words>}
      {all && (
        <Hint>
          Media pubblicata per il {AVERAGES_YEAR}: {money(all.published)} lordi l&apos;anno{aged && `, ${money(aged.published)} per la tua età`}.
        </Hint>
      )}
      <Hint>
        Fonte: Eurostat, retribuzioni {AVERAGES_YEAR}, portate ai prezzi di {monthName(LAST_PRICES)} da Job Radar: Eurostat non
        risponde di questi conti. Gruppi larghi, non singoli lavori; aziende con almeno 10 dipendenti, senza agricoltura e pubblica
        amministrazione.
      </Hint>
    </Section>
  );
}

function ownBar({ line, last }: PayNow) {
  const scaled = line.row.hours !== FULL_TIME;
  // null before 1996, when there are no prices: as it was
  const today = last ? atTodaysPrices(line.full, line.job.end - 1) : null;
  const value = today ?? line.full;
  const estimated = line.estimated || today !== null;
  return {
    name: `${last ? 'Il tuo ultimo stipendio' : 'Il tuo stipendio'}${today === null ? '' : ', ai prezzi di oggi'}${scaled ? `, riportato a ${FULL_TIME} ore` : ''}`,
    value: estimated || scaled ? round(value) : value, estimated, own: true,
  };
}
