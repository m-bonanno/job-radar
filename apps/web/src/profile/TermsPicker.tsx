import { useId, useState } from 'react';
import { Icon, ICON } from '../components/Icon.tsx';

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
 * and a count shown on each chip (e.g. how many postings an excluded word discarded).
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
}) {
  const { terms, onChange, label, suggestions, taken = [], options, counts, countLabel } = props;
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [announce, setAnnounce] = useState('');
  const listId = useId();

  const addWords = (words: string[]) => {
    const next = [...terms];
    for (const t of words) if (!has(next, t)) next.push(t);
    if (next.length !== terms.length) {
      onChange(next);
      setAnnounce(`Aggiunto: ${words.join(', ')}`);
    }
  };
  const add = () => {
    // Commas add several at once
    addWords(text.split(',').map((s) => s.trim()).filter(Boolean));
    setText('');
  };

  const free = (words: string[]) => words.filter((w) => !has(terms, w) && !has(taken, w));
  const groups = (suggestions ?? []).map((g) => ({ ...g, words: free(g.words) })).filter((g) => g.words.length);
  const relatedGroups = groups.filter((g) => g.related !== false);
  const first = relatedGroups.flatMap((g) => g.words).slice(0, SHOWN);
  const more = groups.reduce((n, g) => n + g.words.length, 0) > first.length;
  const shownGroups = all ? groups : [];
  const chip = (w: string) => (
    <button key={w} type="button" className="suggestion" aria-label={`Aggiungi ${w}`} onClick={() => addWords([w])}>
      + {w}
    </button>
  );

  return (
    <div className={`terms ${props.className ?? ''}`}>
      {terms.length > 0 && (
        <ul className="chips" aria-label={label}>
          {terms.map((t) => {
            const n = counts?.[t.toLowerCase().replace(/\*$/, '')];
            return (
              <li key={t} className="chip">
                {t}
                {n ? <span className="chip-count" title={countLabel?.(n)}>{countLabel ? countLabel(n) : n}</span> : null}
                <button type="button" className="chip-x" aria-label={`Togli ${t}`} onClick={() => onChange(terms.filter((x) => x !== t))}>
                  <Icon d={ICON.x} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="add-row">
        <input value={text} placeholder={props.placeholder} aria-label={`Aggiungi a: ${label}`}
          list={options?.length ? listId : undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }} />
        {options?.length ? (
          <datalist id={listId}>{options.filter((o) => !has(terms, o)).map((o) => <option key={o} value={o} />)}</datalist>
        ) : null}
        <button type="button" className="btn" onClick={add} disabled={!text.trim()}>
          <Icon d={ICON.plus} /> Aggiungi
        </button>
      </div>
      {groups.length > 0 && (
        <div className="suggestions">
          {!all ? (
            first.length > 0 && <div className="suggestion-row"><span className="muted small">Suggeriti:</span>{first.map(chip)}</div>
          ) : (
            shownGroups.map((g) => (
              <div key={g.heading ?? 'all'} className="suggestion-row">
                {g.heading && <span className="muted small suggestion-head">{g.heading}</span>}
                {g.words.map(chip)}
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
