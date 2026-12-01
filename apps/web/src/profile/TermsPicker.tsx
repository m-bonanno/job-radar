import { useState } from 'react';
import { Icon, ICON } from '../components/Icon.tsx';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A list of words as removable chips, with an input to add more */
export function TermsPicker(props: {
  terms: string[];
  onChange: (terms: string[]) => void;
  /** Accessible name of the list, e.g. "Ricerche per Segreteria" */
  label: string;
  placeholder: string;
  className?: string;
}) {
  const { terms, onChange, label } = props;
  const [text, setText] = useState('');
  const add = () => {
    // Commas add several at once
    const fresh = text.split(',').map((s) => s.trim()).filter(Boolean);
    const next = [...terms];
    for (const t of fresh) if (!next.some((x) => same(x, t))) next.push(t);
    if (next.length !== terms.length) onChange(next);
    setText('');
  };

  return (
    <div className={`terms ${props.className ?? ''}`}>
      {terms.length > 0 && (
        <ul className="chips" aria-label={label}>
          {terms.map((t) => (
            <li key={t} className="chip">
              {t}
              <button type="button" className="chip-x" aria-label={`Togli ${t}`} title="Togli"
                onClick={() => onChange(terms.filter((x) => x !== t))}>
                <Icon d={ICON.x} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="add-row">
        <input value={text} placeholder={props.placeholder} aria-label={`Aggiungi a: ${label}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }} />
        <button type="button" className="btn" onClick={add} disabled={!text.trim()}>
          <Icon d={ICON.plus} /> Aggiungi
        </button>
      </div>
    </div>
  );
}
