import type { Profile } from '../api.ts';
import { NEARBY_TOWNS, PERUGIA_DISTRICTS } from '../lib/constants.ts';
import { TermsPicker } from './TermsPicker.tsx';

type Loc = Profile['location'];

const has = (list: string[], p: string) => list.some((x) => x.toLowerCase() === p.toLowerCase());
const without = (list: string[], p: string) => list.filter((x) => x.toLowerCase() !== p.toLowerCase());

/**
 * Accepted zones as toggle chips (accepted or not set), grouped; excluded zones as a
 * separate list. A zone is never both.
 */
export function AreaPicker({ location, onChange }: { location: Loc; onChange: (l: Loc) => void }) {
  const allowed = location.allowedPlaces;
  const blocked = location.blockedPlaces ?? [];
  const presets = [...PERUGIA_DISTRICTS, ...NEARBY_TOWNS];
  const others = allowed.filter((p) => !has(presets, p));

  const toggle = (p: string) => {
    if (has(allowed, p)) onChange({ ...location, allowedPlaces: without(allowed, p) });
    else onChange({ ...location, allowedPlaces: [...allowed, p], blockedPlaces: without(blocked, p) });
  };
  const setOthers = (list: string[]) => {
    const kept = allowed.filter((p) => has(presets, p));
    const added = list.filter((p) => !has(kept, p));
    onChange({
      ...location,
      allowedPlaces: [...kept, ...added],
      blockedPlaces: blocked.filter((b) => !has(added, b)),
    });
  };
  const setBlocked = (list: string[]) =>
    onChange({ ...location, blockedPlaces: list, allowedPlaces: allowed.filter((a) => !has(list, a)) });

  const group = (title: string, places: string[]) => (
    <div className="zone-group">
      <h4>{title}</h4>
      <div className="chips">
        {/* Excluded places are listed only under "Zone da escludere" */}
        {places.filter((p) => !has(blocked, p)).map((p) => {
          const isBlocked = has(blocked, p);
          return (
            <button key={p} type="button" className={`place ${isBlocked ? 'excluded' : ''}`}
              aria-pressed={has(allowed, p)} title={isBlocked ? 'Esclusa: clicca per accettarla' : undefined}
              onClick={() => toggle(p)}>
              {p}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="area">
      <p className="hint">Tocca le zone in cui va bene lavorare. Gli annunci fuori da queste zone vengono scartati.</p>
      {group('Perugia (quartieri)', PERUGIA_DISTRICTS)}
      {group('Paesi vicini', NEARBY_TOWNS)}
      <div className="zone-group">
        <h4>Altre zone accettate</h4>
        <TermsPicker terms={others} onChange={setOthers} label="Altre zone accettate" placeholder="Aggiungi un paese o una zona…" />
      </div>
      <div className="zone-group">
        <h4>Zone da escludere</h4>
        <p className="hint">Scartate anche quando l'annuncio dice solo "{location.searchWhere}" ma la descrizione le nomina.</p>
        <TermsPicker className="excluded" terms={blocked} onChange={setBlocked} label="Zone da escludere"
          placeholder="Aggiungi una zona da escludere…" />
      </div>
    </div>
  );
}
