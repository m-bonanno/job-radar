import type { FocusEvent } from 'react';
import { QUICK_FILTER_HINT, QUICK_FILTER_LABEL, QUICK_FILTERS, toggleQuick } from '../../../../shared/rules.ts';
import type { QuickFilter } from '../api.ts';
import { plural } from '../lib/format.ts';

/** The quick filters about your stars, apart from the ones about what the posting says (#248) */
const YOURS: readonly QuickFilter[] = ['rated', 'unrated'];

/**
 * The quick filters above the list, always in view: on/off buttons that keep only the postings saying where the job
 * is, who hires or what it pays, then, after a divider, the ones you gave stars to or not yet (one of the two at a
 * time), each with how many postings of the list it would keep (0 included)
 */
export function QuickFilters(props: {
  on: readonly QuickFilter[];
  /** Undefined while the archive's are on their way */
  counts: Record<QuickFilter, number> | undefined;
  onChange: (on: QuickFilter[]) => void;
}) {
  const { on, counts } = props;
  const toggle = (k: QuickFilter) => props.onChange(toggleQuick(on, k));
  // On a phone the row scrolls sideways: a button reached with the keyboard, or tapped half hidden, comes into view
  const reveal = (e: FocusEvent<HTMLButtonElement>) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return (
    <div className="quick-filters" role="group" aria-label="Filtri rapidi">
      {QUICK_FILTERS.map((k, i) => {
        const n = counts?.[k];
        // The divider before the first of your own
        const apart = YOURS.includes(k) && i > 0 && !YOURS.includes(QUICK_FILTERS[i - 1]!);
        return [
          apart && <span key={`${k}-sep`} className="quick-sep" aria-hidden="true" />,
          <button key={k} type="button" className="quick-filter" aria-pressed={on.includes(k)} title={QUICK_FILTER_HINT[k]}
            aria-label={n === undefined ? undefined : `${QUICK_FILTER_LABEL[k]}, ${plural(n, 'annuncio', 'annunci')}`}
            onClick={() => toggle(k)} onFocus={reveal}>
            {QUICK_FILTER_LABEL[k]}
            {n !== undefined && <span className="count">{n}</span>}
          </button>,
        ];
      })}
    </div>
  );
}
