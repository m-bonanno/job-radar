import { Fragment } from 'react';
import { Separator, SROnly, ToggleGroup, ToggleTextButton } from '@viraui/react';
import { QUICK_FILTER_HINT, QUICK_FILTER_LABEL, QUICK_FILTERS, toggleQuick } from '../../../../shared/rules.ts';
import type { QuickFilter } from '../api.ts';
import { plural } from '../lib/format.ts';

/** How many postings a filter would keep, after its name; nothing while the number is unknown */
export const Count = ({ n }: { n: number | undefined }) => n !== undefined && (
  <> <span className="quick-count" aria-hidden="true">{n}</span><SROnly>{plural(n, 'annuncio', 'annunci')}</SROnly></>
);

/** On/off, with how many postings of the list it would keep. As wide on as off: the row doesn't wrap at a click */
function Pill(props: { value: string; label: string; hint: string; count: number | undefined; onToggle: () => void }) {
  return (
    <ToggleTextButton value={props.value} size="s" radius="pill" variant="secondary" pressedVariant="primary" className="quick-filter" title={props.hint}
      onPressedChange={props.onToggle}
      // On a phone the row scrolls sideways: a pill reached with the keyboard, or tapped half hidden, comes into view
      onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}>
      {props.label}<Count n={props.count} />
    </ToggleTextButton>
  );
}

/** The quick filters about your stars, apart from the ones about what the posting says (#248) */
const YOURS: readonly QuickFilter[] = ['rated', 'unrated'];

/**
 * The quick filters above the list, always in view: only the postings saying where the job is, who hires or what it
 * pays, then, after a divider, the ones you gave stars to or not yet (one of the two at a time), and in «Da vedere» the
 * ones sent to Telegram; each with how many postings it would keep (0 included). One stop of the keyboard, then the arrows
 */
export function QuickFilters(props: {
  on: readonly QuickFilter[];
  /** Undefined while the archive's are on their way */
  counts: Record<QuickFilter, number> | undefined;
  onChange: (on: QuickFilter[]) => void;
  /** «Su Telegram», when some of the list were sent there */
  sent?: { on: boolean; count: number; onToggle: () => void };
}) {
  const { on, counts, sent } = props;
  return (
    <ToggleGroup multiple value={[...on, ...(sent?.on ? ['sent'] : [])]} className="quick-filters" aria-label="Filtri rapidi">
      {QUICK_FILTERS.map((k, i) => (
        <Fragment key={k}>
          {YOURS.includes(k) && i > 0 && !YOURS.includes(QUICK_FILTERS[i - 1]!) && <Separator orientation="vertical" vPadding="xs" hPadding="2xs" aria-hidden="true" />}
          <Pill value={k} label={QUICK_FILTER_LABEL[k]} hint={QUICK_FILTER_HINT[k]} count={counts?.[k]}
            onToggle={() => props.onChange(toggleQuick(on, k))} />
        </Fragment>
      ))}
      {sent && <Pill value="sent" label="Su Telegram" hint="Solo gli annunci che Job Radar ti ha mandato su Telegram" {...sent} />}
    </ToggleGroup>
  );
}
