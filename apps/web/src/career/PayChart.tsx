import { useState, type PointerEvent } from 'react';
import { Stack, Text } from '@viraui/react';
import { AreaClosed, AxisBottom, AxisLeft, Circle, GridRows, Group, Line, LinePath, localPoint, scaleLinear, useParentSize } from '@viraui/charts';
import { LAST_PRICES, monthName, type Growth, type Month, type PayLine } from '../../../../shared/career.ts';
import { Hint, Section } from '../components/Section.tsx';
import { keepingUp, money, payRuns, round, yearTicks } from '../lib/career.ts';

const HEIGHT = 224;
const MARGIN = { top: 12, right: 8, bottom: 28, left: 56 };
const PAY = { stroke: 'var(--accent)', strokeWidth: 2 };
const PRICES = { stroke: 'var(--muted)', strokeWidth: 1.5, strokeDasharray: '4 4' };

/** Where the figures of the prices come from, and up to when */
export function PricesSource() {
  return (
    <Hint>
      Prezzi: Eurostat, indice dei prezzi al consumo per l&apos;Italia, fino a {monthName(LAST_PRICES)}. Il confronto è tra i
      mesi, non tra le medie degli anni. Eurostat non risponde di questi conti.
    </Hint>
  );
}

/**
 * «Lo stipendio nel tempo»: the pay as it was paid, in steps, and dashed what the first one would need to be to keep up with
 * prices. The figures of a month are read above it, today's until one is pointed at or touched: the recipe of ViraUI's charts for
 * a phone, here at every width. The list of the pays holds them all in words
 */
export function PayChart({ lines, growth, now }: { lines: readonly PayLine[]; growth: Growth | null; now: Month }) {
  const { parentRef, width } = useParentSize({ debounceTime: 0 });
  const [touched, setPicked] = useState<Month | null>(null);
  const start = Math.min(...lines.map((l) => l.start));
  const end = Math.max(...lines.map((l) => l.end));
  const last = end - 1;
  // Not a month of before the pays were corrected
  const picked = touched !== null && touched >= start && touched <= last ? touched : null;
  const at = picked ?? last;
  const prices = keepingUp(lines, growth);
  const there = lines.filter((l) => l.start <= at && at < l.end);
  const needed = prices.find((p) => p.at === at);
  const estimated = lines.some((l) => l.estimated);
  const scaled = lines.some((l) => l.row.hours !== lines[0]!.row.hours);
  return (
    <Section title="Lo stipendio nel tempo" level={3}>
      <Stack rowGap="l">
        <Stack rowGap="m">
          <Text size="s" tone="muted">{picked === null && at >= now ? 'Oggi' : monthName(at)}</Text>
          <Stack direction="row" wrap columnGap="l" rowGap="m">
            {/* Two jobs at once in one figure: the plot stays still under the finger */}
            <Figure sample={PAY} name="Lordo all'anno" value={there.map((l) => money(l.estimated ? round(l.gross) : l.gross)).join(' e ') || 'nessuno'} />
            {prices.length > 0 && <Figure sample={PRICES} name="Per stare al passo coi prezzi" value={needed ? money(round(needed.gross)) : 'dopo il confronto'} />}
          </Stack>
        </Stack>
        <div ref={parentRef} style={{ width: '100%', height: HEIGHT }}>
          {width > 0 && (
            <PayPlot width={width} lines={lines} prices={prices} start={start} end={end} picked={picked} onPick={setPicked} />
          )}
        </div>
      </Stack>
      {prices.length > 0 && (
        <Hint>
          La linea tratteggiata parte dal primo stipendio e sale con i prezzi{scaled && ', contando le ore di ogni lavoro'}: se la tua
          sta sopra, lo stipendio è cresciuto davvero.
        </Hint>
      )}
      {estimated && <Hint>Dove hai scritto il netto, il lordo è una stima.</Hint>}
      <PricesSource />
    </Section>
  );
}

/** A figure of the month being read, beside a sample of its line */
function Figure({ sample, name, value }: { sample: typeof PAY; name: string; value: string }) {
  return (
    <Stack rowGap="m">
      <Stack direction="row" vAlign="center" columnGap="s">
        <svg width={20} height={8} aria-hidden="true"><Line from={{ x: 0, y: 4 }} to={{ x: 20, y: 4 }} {...sample} /></svg>
        <Text size="s" tone="muted">{name}</Text>
      </Stack>
      <Text size="xl" weight="semibold">{value}</Text>
    </Stack>
  );
}

/** The plot at a width that is known: what the page draws once it has measured its place */
export function PayPlot({ width, lines, prices, start, end, picked, onPick }: {
  width: number;
  lines: readonly PayLine[];
  prices: ReturnType<typeof keepingUp>;
  start: Month;
  end: Month;
  picked: Month | null;
  onPick: (at: Month | null) => void;
}) {
  const inner = { width: width - MARGIN.left - MARGIN.right, height: HEIGHT - MARGIN.top - MARGIN.bottom };
  const x = scaleLinear<number>({ domain: [start, end], range: [0, inner.width] });
  const y = scaleLinear<number>({ domain: [0, Math.max(...lines.map((l) => l.gross), ...prices.map((p) => p.gross))], range: [inner.height, 0], nice: 3 });
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const point = localPoint(e);
    if (point) onPick(Math.max(start, Math.min(end - 1, Math.floor(x.invert(point.x - MARGIN.left)))));
  };
  const there = picked === null ? [] : lines.filter((l) => l.start <= picked && picked < l.end);
  const [first, today] = [lines.reduce((a, b) => (b.start < a.start ? b : a)), lines.reduce((a, b) => (b.end > a.end ? b : a))];
  return (
    <svg width={width} height={HEIGHT} role="img" style={{ touchAction: 'pan-y' }} onPointerMove={pick} onPointerDown={pick}
      // A finger lifted leaves what it chose
      onPointerLeave={(e) => e.pointerType === 'mouse' && onPick(null)}
      aria-label={`Da ${money(round(first.gross))} lordi l'anno di ${monthName(first.start)} a ${money(round(today.gross))}. Tutte le cifre sono in «Gli stipendi».`}>
      <Group left={MARGIN.left} top={MARGIN.top}>
        <GridRows scale={y} width={inner.width} numTicks={3} />
        {payRuns(lines).map((run) => (
          <AreaClosed key={`${run[0]!.at}-${run[0]!.gross}`} data={run} x={(p) => x(p.at)} y={(p) => y(p.gross)} yScale={y} {...PAY} />
        ))}
        <LinePath data={prices} x={(p) => x(p.at)} y={(p) => y(p.gross)} {...PRICES} />
        {picked !== null && <Line from={{ x: x(picked), y: 0 }} to={{ x: x(picked), y: inner.height }} strokeWidth={1} stroke="var(--muted)" />}
        {lines.map((l) => <Circle key={l.row.id} cx={x(l.start)} cy={y(l.gross)} r={5} fill={PAY.stroke} stroke="var(--panel)" strokeWidth={2} />)}
        {there.map((l) => <Circle key={l.row.id} cx={x(picked!)} cy={y(l.gross)} r={6} fill={PAY.stroke} stroke="var(--panel)" strokeWidth={2} />)}
        <AxisLeft scale={y} hideAxisLine hideTicks numTicks={3} tickFormat={(v) => (Number(v) === 0 ? '0' : `${Number(v) / 1000} mila`)} />
        <AxisBottom top={inner.height} scale={x} hideAxisLine hideTicks tickValues={yearTicks(x, start, end, inner.width)}
          tickFormat={(v) => String(Number(v) / 12)} />
      </Group>
    </svg>
  );
}
