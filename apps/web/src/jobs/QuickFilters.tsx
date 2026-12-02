import type { FocusEvent } from 'react';
import { QUICK_FILTER_HINT, QUICK_FILTER_LABEL, QUICK_FILTERS } from '../../../../shared/rules.ts';
import type { QuickFilter } from '../api.ts';
import { plural } from '../lib/format.ts';

/**
 * The quick filters above the list, always in view: on/off buttons that keep only the postings saying where
 * the job is, who hires or what it pays, each with how many postings of the list it would keep (0 included)
 */
export function QuickFilters(props: {
  on: readonly QuickFilter[];
  /** Undefined while the archive's are on their way */
  counts: Record<QuickFilter, number> | undefined;
  onChange: (on: QuickFilter[]) => void;
}) {
  const { on, counts } = props;
  // Kept in the order of the buttons: the same filters make the same archive request
  const toggle = (k: QuickFilter) => props.onChange(QUICK_FILTERS.filter((x) => (x === k ? !on.includes(k) : on.includes(x))));
  // On a phone the row scrolls sideways: a button reached with the keyboard, or tapped half hidden, comes into view
  const reveal = (e: FocusEvent<HTMLButtonElement>) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return (
    <div className="quick-filters" role="group" aria-label="Filtri rapidi">
      {QUICK_FILTERS.map((k) => {
        const n = counts?.[k];
        return (
          <button key={k} type="button" className="quick-filter" aria-pressed={on.includes(k)} title={QUICK_FILTER_HINT[k]}
            aria-label={n === undefined ? undefined : `${QUICK_FILTER_LABEL[k]}, ${plural(n, 'annuncio', 'annunci')}`}
            onClick={() => toggle(k)} onFocus={reveal}>
            {QUICK_FILTER_LABEL[k]}
            {n !== undefined && <span className="count">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
