import type { Profile } from '../api.ts';
import { TermsPicker } from './TermsPicker.tsx';

type Loc = Profile['location'];

const has = (list: string[], p: string) => list.some((x) => x.toLowerCase() === p.toLowerCase());
const without = (list: string[], p: string) => list.filter((x) => x.toLowerCase() !== p.toLowerCase());
const MAX_SUGGESTIONS = 24;

/**
 * Accepted zones, with one-tap suggestions from the places in the postings found so far,
 * and excluded zones as a separate list. A zone is never both.
 */
export function AreaPicker(props: { location: Loc; seenPlaces: string[]; onChange: (l: Loc) => void }) {
  const { location, seenPlaces, onChange } = props;
  const allowed = location.allowedPlaces;
  const blocked = location.blockedPlaces ?? [];
  const suggestions = seenPlaces.filter((p) => !has(allowed, p) && !has(blocked, p)).slice(0, MAX_SUGGESTIONS);

  const setAllowed = (list: string[]) =>
    onChange({ ...location, allowedPlaces: list, blockedPlaces: blocked.filter((b) => !has(list, b)) });
  const setBlocked = (list: string[]) =>
    onChange({ ...location, blockedPlaces: list, allowedPlaces: allowed.filter((a) => !has(list, a)) });
  const add = (p: string) => onChange({ ...location, allowedPlaces: [...allowed, p], blockedPlaces: without(blocked, p) });

  return (
    <div className="area">
      <div className="zone-group">
        <h4>Zone accettate</h4>
        <p className="hint">Paesi, città o quartieri in cui va bene lavorare. Gli annunci fuori da queste zone vengono scartati.</p>
        <TermsPicker terms={allowed} onChange={setAllowed} label="Zone accettate" placeholder="Aggiungi un paese o una zona…" />
      </div>
      {suggestions.length > 0 && (
        <div className="zone-group">
          <h4>Zone trovate negli annunci</h4>
          <p className="hint">Tocca una zona per accettarla.</p>
          <div className="chips">
            {suggestions.map((p) => (
              <button key={p} type="button" className="place" aria-pressed={false} onClick={() => add(p)}>+ {p}</button>
            ))}
          </div>
        </div>
      )}
      <div className="zone-group">
        <h4>Zone da escludere</h4>
        <p className="hint">Scartate anche quando l'annuncio dice solo "{location.searchWhere}" ma la descrizione le nomina.</p>
        <TermsPicker className="excluded" terms={blocked} onChange={setBlocked} label="Zone da escludere"
          placeholder="Aggiungi una zona da escludere…" />
      </div>
    </div>
  );
}
