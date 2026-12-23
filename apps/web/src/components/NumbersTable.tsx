import { Fragment, type ReactNode } from 'react';
import { Bleed, Text } from '@viraui/react';

/** On more lines where there is little room, never inside a word */
const whole = (label: string) => label.split(' ').map((word, i) => (
  <Fragment key={i}>{i > 0 && ' '}<Text whiteSpace="nowrap">{word}</Text></Fragment>
));

/** Numbers under each other: a row each, a column for every one of `columns`. The lines and the space are ViraUI's own, the
    words in line with what is around */
export function NumbersTable({ columns, rows }: {
  columns: readonly { id: string; label: string }[];
  rows: readonly { label: string; values: readonly ReactNode[]; /** A part of the row above */ sub?: boolean }[];
}) {
  return (
    <Bleed amount="s"><table data-table-separators>
      <thead>
        <tr>
          <th scope="col"><span className="sr-only">Cosa</span></th>
          {columns.map((c) => (
            <Text key={c.id} size="s" weight="semibold" align="end" whiteSpace="normal" render={<th scope="col" />}>{whole(c.label)}</Text>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <Text size="s" tone="muted" whiteSpace="normal" render={<th scope="row" />}>
              {r.sub && <><span aria-hidden="true">↳ </span><span className="sr-only">di cui: </span></>}{whole(r.label)}
            </Text>
            {columns.map((c, i) => (
              <Text key={c.id} size="s" align="end" whiteSpace="nowrap" tone={r.sub ? 'muted' : undefined} weight={r.sub ? undefined : 'semibold'} render={<td />}>{r.values[i]}</Text>
            ))}
          </tr>
        ))}
      </tbody>
    </table></Bleed>
  );
}
