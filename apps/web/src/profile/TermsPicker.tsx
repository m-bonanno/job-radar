import { useEffect, useId, useRef, useState } from 'react';
import { Button, Textfield } from '@viraui/react';
import { Icon, ICON } from '../components/Icon.tsx';
import { focusTarget, nextInList } from '../lib/a11y.ts';
import { pairForms, type SuggestionChip } from '../../../../shared/suggestions.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const has = (list: string[], t: string) => list.some((x) => same(x, t));
const SHOWN = 8;

export interface SuggestionGroup {
  heading?: string;
  words: string[];
  /** Related to what the list already has: shown in the short row; the others only when expanded */
  related?: boolean;
}

/**
 * A list of words as removable chips, with an input to add more. Optional: one-tap suggestions
 * (a short row, the rest grouped behind "Altri suggerimenti"), names to complete while typing,
 * and a count shown on each chip (e.g. how many postings an excluded word discarded). With a limit
 * (from PROFILE_LIMITS), words too long or beyond the count are not added and the reason is shown.
 */
export function TermsPicker(props: {
  terms: string[];
  onChange: (terms: string[]) => void;
  /** Accessible name of the list, e.g. "Ricerche per Segreteria" */
  label: string;
  placeholder: string;
  className?: string;
  suggestions?: SuggestionGroup[];
  /** Words not to suggest (e.g. already used in another list) */
  taken?: string[];
  /** Completions while typing (zone names already known) */
  options?: string[];
  counts?: Record<string, number>;
  countLabel?: (n: number) => string;
  /** How many words the list may hold, and each word's length (what the server accepts) */
  limit?: { items: number; length: number };
  /** Words of the same list shown elsewhere (zones ticked on the map, common words ticked): they count too */
  elsewhere?: number;
}) {
  const { terms, onChange, label, suggestions, taken = [], options, counts, countLabel, limit, elsewhere = 0 } = props;
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [problem, setProblem] = useState('');
  const listId = useId();
  // A chip's × and a suggestion remove themselves: on the next drawing the focus goes to the next one of the same
  // kind, else the one before, else the field (#166)
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const refocus = useRef<{ kind: 'term' | 'suggestion'; key: string | undefined } | null>(null);
  useEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    (focusTarget(box.current, r.kind, r.key) ?? field.current)?.focus();
  });
  const room = limit ? limit.items - elsewhere : Infinity;
  const full = terms.length >= room;

  /** Adds the words that fit; returns the ones left out */
  const addWords = (words: string[]): string[] => {
    const next = [...terms];
    const long: string[] = [];
    const over: string[] = [];
    for (const t of words) {
      if (has(next, t)) continue;
      if (limit && t.length > limit.length) long.push(t);
      else if (next.length >= room) over.push(t);
      else next.push(t);
    }
    if (next.length !== terms.length) onChange(next);
    const why = limit && long.length ? `Troppo lungo: al massimo ${limit.length} caratteri per voce.`
      : limit && over.length ? `Elenco pieno: al massimo ${limit.items} voci. Togline una per aggiungerne un'altra.` : '';
    setProblem(why);
    const added = next.slice(terms.length);
    setAnnounce([added.length ? `Aggiunto: ${added.join(', ')}.` : '', why].filter(Boolean).join(' '));
    return [...long, ...over];
  };
  const add = () => {
    // Commas add several at once; what doesn't fit stays in the field
    setText(addWords(text.split(',').map((s) => s.trim()).filter(Boolean)).join(', '));
  };

  const fits = (w: string) => !limit || w.length <= limit.length;
  const free = (words: string[]) => words.filter((w) => fits(w) && !has(terms, w) && !has(taken, w));
  // The two forms of a job name are one chip, «cassiere/a», that adds both
  const groups = (suggestions ?? []).map((g) => ({ ...g, chips: pairForms(free(g.words)) })).filter((g) => g.chips.length);
  const relatedGroups = groups.filter((g) => g.related !== false);
  const first = relatedGroups.flatMap((g) => g.chips).slice(0, SHOWN);
  const more = groups.reduce((n, g) => n + g.chips.length, 0) > first.length;
  const shownGroups = all ? groups : [];
  const shownLabels = (all ? shownGroups.flatMap((g) => g.chips) : first).map((c) => c.label);
  const chip = (c: SuggestionChip) => (
    <button key={c.label} type="button" className="suggestion" aria-label={`Aggiungi ${c.label}`} data-suggestion={c.label}
      onClick={() => {
        refocus.current = { kind: 'suggestion', key: nextInList(shownLabels, shownLabels.filter((l) => l !== c.label), c.label) };
        addWords(c.words);
      }}>
      + {c.label}
    </button>
  );
  const remove = (t: string) => {
    const rest = terms.filter((x) => x !== t);
    refocus.current = { kind: 'term', key: nextInList(terms, rest, t) };
    onChange(rest);
    setProblem('');
    setAnnounce(`Tolto: ${t}.`);
  };

  return (
    <div className={`terms ${props.className ?? ''}`} ref={box}>
      {terms.length > 0 && (
        <ul className="chips" aria-label={label}>
          {terms.map((t) => {
            const n = counts?.[t.toLowerCase().replace(/\*$/, '')];
            return (
              <li key={t} className="chip">
                {t}
                {n ? <span className="count" title={countLabel?.(n)}>{countLabel ? countLabel(n) : n}</span> : null}
                <button type="button" className="chip-x" aria-label={`Togli ${t}`} data-term={t} onClick={() => remove(t)}>
                  <Icon d={ICON.x} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="add-row">
        <div className="grow">
          <Textfield ref={field} value={text} placeholder={props.placeholder} aria-label={`Aggiungi a: ${label}`}
            list={options?.length ? listId : undefined}
            onValueChange={setText}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }} />
        </div>
        {options?.length ? (
          <datalist id={listId}>{options.filter((o) => !has(terms, o)).map((o) => <option key={o} value={o} />)}</datalist>
        ) : null}
        <Button variant="secondary" addon={<Icon d={ICON.plus} />} onClick={add} disabled={!text.trim()}>
          Aggiungi
        </Button>
      </div>
      {problem ? <small className="hint bad">{problem}</small>
        : limit && full && <small className="hint">Elenco pieno: al massimo {limit.items} voci.</small>}
      {!full && groups.length > 0 && (
        <div className="suggestions">
          {!all ? (
            first.length > 0 && <div className="suggestion-row"><span className="muted small">Suggeriti:</span>{first.map(chip)}</div>
          ) : (
            shownGroups.map((g) => (
              <div key={g.heading ?? 'all'} className="suggestion-row">
                {g.heading && <span className="muted small suggestion-head">{g.heading}</span>}
                {g.chips.map(chip)}
              </div>
            ))
          )}
          {more && (
            <button type="button" className="link small" onClick={() => setAll((a) => !a)}>
              {all ? 'Meno suggerimenti' : first.length ? 'Altri suggerimenti' : 'Suggerimenti di altre aree'}
            </button>
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{announce}</span>
    </div>
  );
}
